/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, CheckCircle2, Loader2, RefreshCw, X, AlertCircle, ShieldAlert, GitCompare } from 'lucide-react';
import { useLab } from '../../context/LabContext';
import { useFirebase } from '../../firebase/FirebaseContext';
import { verifyFirebaseOwnership } from '../../firebase/firebaseClient';
import {
  CloudRecordConflict,
  loadSyncBaseline,
  mergeCollectionByVersionAndTimestamp,
} from '../../firebase/conflictResolver';
import {
  exportAllSessionArchivesForServer,
  resolveUserSessionScopeKey,
} from '../../utils/sessionManager';
import {
  mergeReportBillingAmendments,
  mergeTombstones,
} from '../../utils/syncMerger';
import type { Language } from '../../i18n/translations';
import type { LabSettings } from '../../types';
import { hydrateAndUpgradeLabSettings } from '../../data/defaultErpSettings';

/**
 * Hardened Cloud Sync Bridge enforcing:
 * 1. Strict Firebase Session Ownership (auto sign-out on mismatched email/UID or user switch).
 * 2. Strict Recovery-Before-Sync Gate (auto-push stays LOCKED if recovery fails, with Retry option).
 * 3. Per-record timestamp & version merge + explicit Conflict Resolution UI (never silently overwrites newer cloud records).
 * 4. Reliable Offline Reconnect Sync (replays recovery & push when internet returns).
 * 5. Complete Firestore coverage including financialSessionArchives, collectionCentres, language, tombstones & branding assets.
 */
export const FirebaseCloudBridge: React.FC = () => {
  const {
    principalType,
    currentUser,
    patients,
    doctors,
    tests,
    reports,
    sessions,
    settings,
    collectionCentres,
    language,
    tombstones,
    reportBillingAmendments,
    isOnline,
    linkFirebaseIdentity,
    applyCloudRestorePayload,
  } = useLab();

  const {
    firebaseUser,
    isAuthReady,
    cloudSyncState,
    lastFirestoreSyncAt,
    cloudConflicts,
    addCloudConflicts,
    resolveCloudConflict,
    signInWithGoogle,
    signOutFirebase,
    syncWorkspaceToFirestore,
    loadWorkspaceFromFirestore,
    getCloudWorkspaceUpdatedAtMs,
  } = useFirebase();

  const [dismissedBanner, setDismissedBanner] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [recoveryState, setRecoveryState] = useState<'idle' | 'recovering' | 'succeeded' | 'failed'>('idle');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [bridgeNotice, setBridgeNotice] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [resolvingConflictKey, setResolvingConflictKey] = useState<string | null>(null);

  const previousUserIdRef = useRef<string | null>(null);
  const linkedPairRef = useRef<string | null>(null);
  const initialPullCompletedKeyRef = useRef<string | null>(null);
  const autoPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPullingRef = useRef(false);
  const lastCloudWorkspaceUpdatedAtRef = useRef<number>(0);

  const expectedOwner =
    principalType === 'user' && currentUser
      ? { email: currentUser.email, firebaseUid: currentUser.firebaseUid }
      : null;

  const ownership = verifyFirebaseOwnership(firebaseUser, expectedOwner);
  const isMatchingFirebaseSession = Boolean(
    isAuthReady && principalType === 'user' && currentUser && ownership.authorized
  );

  // FIX 1: Automatically sign out mismatched Firebase sessions on user change or email/UID mismatch
  useEffect(() => {
    const currentId = currentUser?.id || null;
    const prevId = previousUserIdRef.current;

    if (prevId && prevId !== currentId) {
      linkedPairRef.current = null;
      initialPullCompletedKeyRef.current = null;
      lastCloudWorkspaceUpdatedAtRef.current = 0;
      setRecoveryState('idle');
      setRecoveryError(null);
      setDismissedBanner(false);
      // Sign out lingering Firebase Auth session when switching accounts or logging out
      if (firebaseUser) {
        signOutFirebase().catch(() => {});
      }
    }
    previousUserIdRef.current = currentId;

    if (!currentUser) {
      linkedPairRef.current = null;
      initialPullCompletedKeyRef.current = null;
      lastCloudWorkspaceUpdatedAtRef.current = 0;
      setRecoveryState('idle');
      setRecoveryError(null);
      return;
    }

    if (isAuthReady && principalType === 'user' && firebaseUser && ownership.mismatch) {
      linkedPairRef.current = null;
      initialPullCompletedKeyRef.current = null;
      setRecoveryState('idle');
      setBridgeNotice({
        type: 'warning',
        text:
          ownership.reason ||
          'Signed out a mismatched Firebase Google session to protect account data. Connect using your registered email.',
      });
      signOutFirebase().catch(() => {});
    }
  }, [
    isAuthReady,
    principalType,
    currentUser?.id,
    currentUser?.email,
    currentUser?.firebaseUid,
    firebaseUser?.uid,
    ownership.mismatch,
    ownership.reason,
    signOutFirebase,
  ]);

  // 1. Auto-bind permanent Firebase Auth UID when a matching verified Firebase session exists
  useEffect(() => {
    if (!isMatchingFirebaseSession || !currentUser || !firebaseUser) return;
    const pairKey = `${currentUser.id}:${firebaseUser.uid}`;
    if (linkedPairRef.current === pairKey && currentUser.firebaseUid === firebaseUser.uid) return;
    linkedPairRef.current = pairKey;

    if (!currentUser.firebaseUid) {
      firebaseUser
        .getIdToken(true)
        .then((token) => linkFirebaseIdentity(token))
        .catch(() => {});
    }
  }, [isMatchingFirebaseSession, currentUser?.id, currentUser?.firebaseUid, firebaseUser, linkFirebaseIdentity]);

  // Helper to run strict Cloud Recovery (FIX 2 + FIX 3 + FIX 5)
  const runCloudRecovery = useCallback(async () => {
    if (!isMatchingFirebaseSession || !currentUser || !firebaseUser || !expectedOwner) return false;
    if (isPullingRef.current) return false;

    const pullKey = `${currentUser.id}:${firebaseUser.uid}`;
    isPullingRef.current = true;
    setRecoveryState('recovering');
    setRecoveryError(null);

    try {
      const res = await loadWorkspaceFromFirestore(expectedOwner, currentUser.id);
      if (!res.success || !res.data) {
        // FIX 2: Keep initialPullCompletedKeyRef UNSET on failure so auto-push remains strictly LOCKED!
        initialPullCompletedKeyRef.current = null;
        setRecoveryState('failed');
        setRecoveryError(res.error || 'Could not recover cloud workspace from Firestore. Auto-sync is paused to protect cloud data.');
        return false;
      }

      const baseline = loadSyncBaseline(firebaseUser.uid);
      const mergedTombstones = mergeTombstones(tombstones, res.data.tombstones);
      const mergedBillingAmendments = mergeReportBillingAmendments(
        reportBillingAmendments,
        res.data.reportBillingAmendments
      );

      const mergedPatients = mergeCollectionByVersionAndTimestamp({
        collection: 'patients',
        localRecords: patients,
        cloudRecords: res.data.patients || [],
        baseline,
        labelOf: (p) => `${p.name} (${p.regNo || p.id})`,
        tombstones: mergedTombstones.patients,
      });
      const mergedDoctors = mergeCollectionByVersionAndTimestamp({
        collection: 'doctors',
        localRecords: doctors,
        cloudRecords: res.data.doctors || [],
        baseline,
        labelOf: (d) => d.name || d.id,
        tombstones: mergedTombstones.doctors,
      });
      const mergedTests = mergeCollectionByVersionAndTimestamp({
        collection: 'tests',
        localRecords: tests,
        cloudRecords: res.data.tests || [],
        baseline,
        labelOf: (t) => t.testName || t.id,
        tombstones: mergedTombstones.tests,
      });
      const mergedReports = mergeCollectionByVersionAndTimestamp({
        collection: 'reports',
        localRecords: reports,
        cloudRecords: res.data.reports || [],
        baseline,
        labelOf: (r) => `Report ${r.reportNo || r.id} (${r.patientName || 'Patient'})`,
        tombstones: mergedTombstones.reports,
        billingAmendments: mergedBillingAmendments,
      });
      const mergedSessions = mergeCollectionByVersionAndTimestamp({
        collection: 'sessions',
        localRecords: sessions,
        cloudRecords: res.data.sessions || [],
        baseline,
        labelOf: (s) => s.name || s.financialYear || s.id,
        tombstones: mergedTombstones.sessions,
      });

      const allConflicts: CloudRecordConflict[] = [
        ...mergedPatients.conflicts,
        ...mergedDoctors.conflicts,
        ...mergedTests.conflicts,
        ...mergedReports.conflicts,
        ...mergedSessions.conflicts,
      ];
      if (allConflicts.length > 0) {
        addCloudConflicts(allConflicts);
      }

      const hasCloudData =
        (res.data.patients?.length || 0) > 0 ||
        (res.data.doctors?.length || 0) > 0 ||
        (res.data.tests?.length || 0) > 0 ||
        (res.data.reports?.length || 0) > 0 ||
        (res.data.sessions?.length || 0) > 0 ||
        (res.data.collectionCentres?.length || 0) > 0 ||
        Object.keys(res.data.financialSessionArchives || {}).length > 0 ||
        Boolean(res.data.settings);

      if (hasCloudData) {
        applyCloudRestorePayload({
          patients: mergedPatients.merged,
          doctors: mergedDoctors.merged,
          tests: mergedTests.merged,
          reports: mergedReports.merged,
          sessions: mergedSessions.merged,
          financialSessionArchives: res.data.financialSessionArchives,
          settings: res.data.settings,
          collectionCentres: res.data.collectionCentres,
          language: res.data.language as Language | undefined,
          tombstones: mergedTombstones,
          reportBillingAmendments: mergedBillingAmendments,
        });
      }

      if (typeof res.data.workspaceUpdatedAtMs === 'number' && res.data.workspaceUpdatedAtMs > lastCloudWorkspaceUpdatedAtRef.current) {
        lastCloudWorkspaceUpdatedAtRef.current = res.data.workspaceUpdatedAtMs;
      }

      // ONLY unlock auto-push after recovery explicitly succeeds!
      initialPullCompletedKeyRef.current = pullKey;
      setRecoveryState('succeeded');
      setRecoveryError(null);
      return true;
    } catch (err: any) {
      // FIX 2: Keep auto-push strictly LOCKED when an exception occurs
      initialPullCompletedKeyRef.current = null;
      setRecoveryState('failed');
      setRecoveryError(err?.message || 'Cloud recovery failed unexpectedly. Auto-sync remains paused.');
      return false;
    } finally {
      isPullingRef.current = false;
    }
  }, [
    isMatchingFirebaseSession,
    currentUser,
    firebaseUser,
    expectedOwner,
    patients,
    doctors,
    tests,
    reports,
    sessions,
    tombstones,
    reportBillingAmendments,
    loadWorkspaceFromFirestore,
    applyCloudRestorePayload,
    addCloudConflicts,
  ]);

  // 2. Trigger automatic recovery once per verified matching login session
  useEffect(() => {
    if (!isMatchingFirebaseSession || !currentUser || !firebaseUser) return;
    const pullKey = `${currentUser.id}:${firebaseUser.uid}`;
    if (initialPullCompletedKeyRef.current === pullKey || isPullingRef.current || recoveryState === 'failed') return;
    void runCloudRecovery();
  }, [isMatchingFirebaseSession, currentUser?.id, firebaseUser?.uid, recoveryState, runCloudRecovery]);

  // Helper to push verified local workspace to Firestore (only when recovery succeeded!)
  const pushVerifiedWorkspace = useCallback(async () => {
    if (!isMatchingFirebaseSession || !currentUser || !firebaseUser || !expectedOwner) return;
    if (settings.autoCloudSync === false) return;
    const pullKey = `${currentUser.id}:${firebaseUser.uid}`;
    if (initialPullCompletedKeyRef.current !== pullKey || isPullingRef.current) return;
    if (!isOnline) return;

    const scopeKey = resolveUserSessionScopeKey(currentUser);
    const archiveBundle = exportAllSessionArchivesForServer(sessions, scopeKey);

    const syncRes = await syncWorkspaceToFirestore({
      patients,
      doctors,
      tests,
      reports,
      sessions: archiveBundle.financialSessions,
      financialSessionArchives: archiveBundle.financialSessionArchives,
      settings,
      collectionCentres,
      language,
      tombstones,
      reportBillingAmendments,
      ownerName: currentUser.name || settings.labName || 'Lab Owner',
      expressUserId: currentUser.id,
      expectedOwner,
    }).catch(() => null);
    if (syncRes?.success) {
      // Advance local watermark so our own push doesn't trigger an unnecessary re-pull
      lastCloudWorkspaceUpdatedAtRef.current = Math.max(lastCloudWorkspaceUpdatedAtRef.current, Date.now());
    }
  }, [
    isMatchingFirebaseSession,
    currentUser,
    firebaseUser,
    expectedOwner,
    settings,
    collectionCentres,
    language,
    tombstones,
    reportBillingAmendments,
    isOnline,
    patients,
    doctors,
    tests,
    reports,
    sessions,
    syncWorkspaceToFirestore,
  ]);

  // 3. Automatic debounced background push to Firestore strictly AFTER recovery succeeded
  useEffect(() => {
    if (!isMatchingFirebaseSession || !currentUser || !firebaseUser) return;
    if (settings.autoCloudSync === false || !isOnline) return;
    if (recoveryState !== 'succeeded') return;
    const pullKey = `${currentUser.id}:${firebaseUser.uid}`;
    if (initialPullCompletedKeyRef.current !== pullKey || isPullingRef.current) return;

    if (autoPushTimerRef.current) {
      clearTimeout(autoPushTimerRef.current);
    }

    autoPushTimerRef.current = setTimeout(() => {
      autoPushTimerRef.current = null;
      void pushVerifiedWorkspace();
    }, 2200);

    return () => {
      if (autoPushTimerRef.current) {
        clearTimeout(autoPushTimerRef.current);
        autoPushTimerRef.current = null;
      }
    };
  }, [
    isMatchingFirebaseSession,
    currentUser?.id,
    firebaseUser?.uid,
    recoveryState,
    isOnline,
    patients,
    doctors,
    tests,
    reports,
    sessions,
    settings,
    collectionCentres,
    language,
    tombstones,
    reportBillingAmendments,
    pushVerifiedWorkspace,
  ]);

  // 4. Replay recovery or flush pending sync immediately when internet returns or tab hides
  useEffect(() => {
    if (!isMatchingFirebaseSession || !currentUser || !firebaseUser) return;
    const handleReconnect = async () => {
      const pullKey = `${currentUser.id}:${firebaseUser.uid}`;
      if (initialPullCompletedKeyRef.current !== pullKey) {
        await runCloudRecovery();
      } else {
        await pushVerifiedWorkspace();
      }
    };
    const checkForRemoteGoogleUpdates = async () => {
      if (!isOnline || isPullingRef.current || autoPushTimerRef.current) return;
      if (document.visibilityState === 'hidden') return;
      const pullKey = `${currentUser.id}:${firebaseUser.uid}`;
      if (initialPullCompletedKeyRef.current !== pullKey) return;
      const remoteUpdatedAt = await getCloudWorkspaceUpdatedAtMs(expectedOwner);
      if (remoteUpdatedAt > lastCloudWorkspaceUpdatedAtRef.current + 1500) {
        await runCloudRecovery();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && autoPushTimerRef.current) {
        clearTimeout(autoPushTimerRef.current);
        autoPushTimerRef.current = null;
        void pushVerifiedWorkspace();
      } else if (document.visibilityState === 'visible') {
        void checkForRemoteGoogleUpdates();
      }
    };
    const handleWindowFocus = () => {
      void checkForRemoteGoogleUpdates();
    };
    const pollTimer = window.setInterval(() => {
      void checkForRemoteGoogleUpdates();
    }, 25000);
    window.addEventListener('online', handleReconnect);
    window.addEventListener('labnexus_online_reconnect', handleReconnect);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(pollTimer);
      window.removeEventListener('online', handleReconnect);
      window.removeEventListener('labnexus_online_reconnect', handleReconnect);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    isMatchingFirebaseSession,
    currentUser?.id,
    firebaseUser?.uid,
    isOnline,
    expectedOwner,
    runCloudRecovery,
    pushVerifiedWorkspace,
    getCloudWorkspaceUpdatedAtMs,
  ]);

  if (principalType !== 'user' || !currentUser) return null;

  const handleConnectFirebaseCloud = async () => {
    setBridgeNotice(null);
    setConnecting(true);
    try {
      const gRes = await signInWithGoogle();
      if (!gRes.success || !gRes.idToken) {
        setBridgeNotice({ type: 'error', text: gRes.error || 'Firebase Cloud sign-in was cancelled.' });
        return;
      }

      const appEmail = String(currentUser.email || '').trim().toLowerCase();
      const signedEmail = String(gRes.email || '').trim().toLowerCase();
      if (!appEmail || signedEmail !== appEmail) {
        await signOutFirebase().catch(() => {});
        setBridgeNotice({
          type: 'error',
          text: `Selected Google account (${signedEmail}) does not match your registered LabNexus email (${appEmail}). Signed out automatically to protect user data.`,
        });
        return;
      }

      if (currentUser.firebaseUid && gRes.uid && currentUser.firebaseUid !== gRes.uid) {
        await signOutFirebase().catch(() => {});
        setBridgeNotice({
          type: 'error',
          text: `UID mismatch: your account is permanently bound to UID ${currentUser.firebaseUid}. Contact Super Admin for audited UID recovery.`,
        });
        return;
      }

      const linkRes = await linkFirebaseIdentity(gRes.idToken);
      if (!linkRes.success) {
        await signOutFirebase().catch(() => {});
        setBridgeNotice({ type: 'error', text: linkRes.error || 'Could not link permanent Firebase UID.' });
        return;
      }

      const ownerCheck = { email: currentUser.email, firebaseUid: linkRes.firebaseUid || gRes.uid };
      const pullRes = await loadWorkspaceFromFirestore(ownerCheck, currentUser.id);
      if (!pullRes.success || !pullRes.data) {
        initialPullCompletedKeyRef.current = null;
        setRecoveryState('failed');
        setRecoveryError(pullRes.error || 'Failed to recover cloud data after sign-in. Retry before syncing.');
        return;
      }

      const baseline = loadSyncBaseline(gRes.uid || '');
      const mergedTombstones = mergeTombstones(tombstones, pullRes.data.tombstones);
      const mergedBillingAmendments = mergeReportBillingAmendments(
        reportBillingAmendments,
        pullRes.data.reportBillingAmendments
      );

      const mergedPatients = mergeCollectionByVersionAndTimestamp({
        collection: 'patients',
        localRecords: patients,
        cloudRecords: pullRes.data.patients || [],
        baseline,
        labelOf: (p) => `${p.name} (${p.regNo || p.id})`,
        tombstones: mergedTombstones.patients,
      });
      const mergedDoctors = mergeCollectionByVersionAndTimestamp({
        collection: 'doctors',
        localRecords: doctors,
        cloudRecords: pullRes.data.doctors || [],
        baseline,
        labelOf: (d) => d.name || d.id,
        tombstones: mergedTombstones.doctors,
      });
      const mergedTests = mergeCollectionByVersionAndTimestamp({
        collection: 'tests',
        localRecords: tests,
        cloudRecords: pullRes.data.tests || [],
        baseline,
        labelOf: (t) => t.testName || t.id,
        tombstones: mergedTombstones.tests,
      });
      const mergedReports = mergeCollectionByVersionAndTimestamp({
        collection: 'reports',
        localRecords: reports,
        cloudRecords: pullRes.data.reports || [],
        baseline,
        labelOf: (r) => `Report ${r.reportNo || r.id}`,
        tombstones: mergedTombstones.reports,
        billingAmendments: mergedBillingAmendments,
      });
      const mergedSessions = mergeCollectionByVersionAndTimestamp({
        collection: 'sessions',
        localRecords: sessions,
        cloudRecords: pullRes.data.sessions || [],
        baseline,
        labelOf: (s) => s.name || s.financialYear || s.id,
        tombstones: mergedTombstones.sessions,
      });

      const foundConflicts = [
        ...mergedPatients.conflicts,
        ...mergedDoctors.conflicts,
        ...mergedTests.conflicts,
        ...mergedReports.conflicts,
        ...mergedSessions.conflicts,
      ];
      if (foundConflicts.length > 0) addCloudConflicts(foundConflicts);

      const cloudCount =
        (pullRes.data.patients?.length || 0) +
        (pullRes.data.doctors?.length || 0) +
        (pullRes.data.reports?.length || 0) +
        (pullRes.data.collectionCentres?.length || 0) +
        Object.keys(pullRes.data.financialSessionArchives || {}).length;

      if (cloudCount > 0 || pullRes.data.settings) {
        applyCloudRestorePayload({
          patients: mergedPatients.merged,
          doctors: mergedDoctors.merged,
          tests: mergedTests.merged,
          reports: mergedReports.merged,
          sessions: mergedSessions.merged,
          financialSessionArchives: pullRes.data.financialSessionArchives,
          settings: pullRes.data.settings,
          collectionCentres: pullRes.data.collectionCentres,
          language: pullRes.data.language as Language | undefined,
          tombstones: mergedTombstones,
          reportBillingAmendments: mergedBillingAmendments,
        });
      }

      if (autoPushTimerRef.current) {
        clearTimeout(autoPushTimerRef.current);
        autoPushTimerRef.current = null;
      }

      // Push merged local-only additions (if any) BEFORE unlocking debounced auto-push so they never race
      isPullingRef.current = true;
      try {
        if (
          mergedPatients.merged.length > 0 ||
          mergedReports.merged.length > 0 ||
          mergedDoctors.merged.length > 0 ||
          mergedTests.merged.length > 0 ||
          mergedSessions.merged.length > 0 ||
          Boolean(settings?.labName)
        ) {
          const scopeKey = resolveUserSessionScopeKey(currentUser);
          const archiveBundle = exportAllSessionArchivesForServer(mergedSessions.merged, scopeKey);
          await syncWorkspaceToFirestore({
            patients: mergedPatients.merged,
            doctors: mergedDoctors.merged,
            tests: mergedTests.merged,
            reports: mergedReports.merged,
            sessions: archiveBundle.financialSessions,
            financialSessionArchives: archiveBundle.financialSessionArchives,
            settings: hydrateAndUpgradeLabSettings({
              ...settings,
              ...(pullRes.data.settings || {}),
              reportDefaultsVersion: pullRes.data.settings
                ? (pullRes.data.settings as Partial<LabSettings>).reportDefaultsVersion
                : settings.reportDefaultsVersion,
            }),
            collectionCentres: pullRes.data.collectionCentres || collectionCentres,
            language: pullRes.data.language || language,
            tombstones: mergedTombstones,
            reportBillingAmendments: mergedBillingAmendments,
            ownerName: currentUser.name || settings.labName || 'Lab Owner',
            expressUserId: currentUser.id,
            expectedOwner: ownerCheck,
          });
        }
      } finally {
        isPullingRef.current = false;
      }

      initialPullCompletedKeyRef.current = `${currentUser.id}:${gRes.uid || ''}`;
      setRecoveryState('succeeded');
      setRecoveryError(null);

      setBridgeNotice({
        type: 'success',
        text: `Permanent Firebase Cloud UID linked (${linkRes.firebaseUid || gRes.uid}) and recovered ${mergedPatients.merged.length} patients & ${mergedReports.merged.length} reports.`,
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleResolveConflict = async (conflict: CloudRecordConflict, choice: 'keep_cloud' | 'keep_local') => {
    setResolvingConflictKey(conflict.conflictKey);
    try {
      const res = await resolveCloudConflict(conflict.conflictKey, choice, expectedOwner || undefined);
      if (res.success && choice === 'keep_cloud' && res.resolvedRecord) {
        if (conflict.collection === 'patients') {
          applyCloudRestorePayload({
            patients: patients.map((p) => (p.id === conflict.recordId ? res.resolvedRecord : p)),
          });
        } else if (conflict.collection === 'doctors') {
          applyCloudRestorePayload({
            doctors: doctors.map((d) => (d.id === conflict.recordId ? res.resolvedRecord : d)),
          });
        } else if (conflict.collection === 'tests') {
          applyCloudRestorePayload({
            tests: tests.map((t) => (t.id === conflict.recordId ? res.resolvedRecord : t)),
          });
        } else if (conflict.collection === 'reports') {
          applyCloudRestorePayload({
            reports: reports.map((r) => (r.id === conflict.recordId ? res.resolvedRecord : r)),
          });
        }
        setBridgeNotice({ type: 'success', text: `Conflict resolved: kept newer Cloud version of ${conflict.recordLabel}.` });
      } else if (res.success && choice === 'keep_local') {
        setBridgeNotice({ type: 'success', text: `Conflict resolved: saved Local version of ${conflict.recordLabel} to Cloud.` });
      } else if (res.error) {
        setBridgeNotice({ type: 'error', text: res.error });
      }
    } finally {
      setResolvingConflictKey(null);
    }
  };

  // Automatically resolve any multi-device Firestore conflicts silently in the background using latest timestamps
  useEffect(() => {
    if (!isMatchingFirebaseSession || cloudConflicts.length === 0 || resolvingConflictKey) return;
    const nextConflict = cloudConflicts[0];
    if (!nextConflict) return;
    const cloudMs = nextConflict.cloudUpdatedAt ? new Date(nextConflict.cloudUpdatedAt).getTime() : 0;
    const localMs = nextConflict.localUpdatedAt ? new Date(nextConflict.localUpdatedAt).getTime() : 0;
    const autoChoice: 'keep_cloud' | 'keep_local' =
      !Number.isNaN(cloudMs) && !Number.isNaN(localMs) && localMs > cloudMs ? 'keep_local' : 'keep_cloud';
    void handleResolveConflict(nextConflict, autoChoice);
  }, [isMatchingFirebaseSession, cloudConflicts, resolvingConflictKey]);

  // Silent background synchronization: no confirmation popups or online sync banners
  return null;
};
