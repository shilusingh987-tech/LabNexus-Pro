/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getAuthToken, getStoredPrincipalType } from './authSession';

// IndexedDB configuration
const IDB_NAME = 'pathoxpert_storage_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'keyvalue';

let dbPromise: Promise<IDBDatabase> | null = null;

function getDB(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.reject(new Error('IndexedDB not supported in this environment'));
  }

  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  return dbPromise;
}

export async function setIndexedDBItem(key: string, value: any): Promise<void> {
  try {
    const db = await getDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);

      // Resolve only after the transaction commits, not merely when put() is queued.
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write transaction was aborted.'));

      try {
        store.put(value, key);
      } catch (err) {
        reject(err);
        try { tx.abort(); } catch {}
      }
    });
  } catch (err) {
    console.warn('IndexedDB setItem error:', err);
    throw err;
  }
}

export async function getIndexedDBItem<T = any>(key: string): Promise<T | null> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result !== undefined ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('IndexedDB getItem error:', err);
    return null;
  }
}

export async function removeIndexedDBItem(key: string): Promise<void> {
  try {
    const db = await getDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);

      // Resolve only after the delete transaction commits.
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB delete transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB delete transaction was aborted.'));

      try {
        store.delete(key);
      } catch (err) {
        reject(err);
        try { tx.abort(); } catch {}
      }
    });
  } catch (err) {
    console.warn('IndexedDB deleteItem error:', err);
    throw err;
  }
}

/**
 * Compresses an image data URL or File to high-DPI web/print resolution (~100-250KB)
 * Prevents localStorage QuotaExceededError while retaining pristine clinical clarity.
 */
export async function compressImageForStorage(
  source: File | string,
  maxWidth = 1600,
  maxHeight = 2400,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    let dataUrlPromise: Promise<string>;

    if (typeof source === 'string') {
      dataUrlPromise = Promise.resolve(source);
    } else {
      dataUrlPromise = new Promise((res, rej) => {
        const reader = new FileReader();
        reader.onload = (e) => res(e.target?.result as string);
        reader.onerror = (e) => rej(e);
        reader.readAsDataURL(source);
      });
    }

    dataUrlPromise
      .then((dataUrl) => {
        // If it's a PDF data URI, we cannot downscale it via canvas
        if (dataUrl.startsWith('data:application/pdf')) {
          resolve(dataUrl);
          return;
        }

        const img = new Image();
        img.onload = () => {
          let { width, height } = img;

          // Check if scaling is needed
          if (width > maxWidth || height > maxHeight) {
            const ratio = Math.min(maxWidth / width, maxHeight / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }

          // Fill white background in case source has transparency and will be converted to JPEG
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          // Export as JPEG with optimal quality
          try {
            const compressed = canvas.toDataURL('image/jpeg', quality);
            // If compressed is significantly smaller or reasonable, use it
            if (compressed.length < dataUrl.length || compressed.length < 500000) {
              resolve(compressed);
            } else {
              // Try slightly higher compression if still large
              const extraCompressed = canvas.toDataURL('image/jpeg', 0.72);
              resolve(extraCompressed);
            }
          } catch {
            resolve(dataUrl);
          }
        };

        img.onerror = () => {
          // If image fails to load in canvas, resolve with original dataUrl
          resolve(dataUrl);
        };

        img.src = dataUrl;
      })
      .catch((err) => {
        reject(err);
      });
  });
}

const LETTERHEAD_IDB_KEY_PREFIX = 'pathoxpert_letterhead_asset_';

/**
 * Resolves the collision-safe, Express-user-scoped IndexedDB key for a user's letterhead.
 * Uses encodeURIComponent so distinct Express user IDs can never collide, and returns null
 * when no authenticated Express user ID is available (NEVER falls back to the unscoped global key).
 */
export function getLetterheadIndexedDbKey(expressUserId?: string | null): string | null {
  const trimmed = typeof expressUserId === 'string' ? expressUserId.trim() : '';
  if (!trimmed) return null;
  return `${LETTERHEAD_IDB_KEY_PREFIX}${encodeURIComponent(trimmed)}`;
}

export async function getUserLetterheadAsset(expressUserId?: string | null): Promise<string | null> {
  const key = getLetterheadIndexedDbKey(expressUserId);
  if (!key) return null;
  return getIndexedDBItem<string>(key);
}

export async function setUserLetterheadAsset(
  expressUserId: string | null | undefined,
  assetDataUrl: string
): Promise<boolean> {
  const key = getLetterheadIndexedDbKey(expressUserId);
  if (!key || !assetDataUrl) return false;
  try {
    await setIndexedDBItem(key, assetDataUrl);
    return true;
  } catch {
    return false;
  }
}

export async function removeUserLetterheadAsset(expressUserId?: string | null): Promise<boolean> {
  const key = getLetterheadIndexedDbKey(expressUserId);
  if (!key) return false;
  try {
    await removeIndexedDBItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears ONLY the specified Express user's scoped IndexedDB letterhead asset.
 * Leaves other users' scoped keys and any pre-existing legacy global key untouched.
 */
export async function clearUserIndexedDBAssets(expressUserId?: string | null): Promise<void> {
  const key = getLetterheadIndexedDbKey(expressUserId);
  if (!key) return;
  await Promise.allSettled([removeIndexedDBItem(key)]);
}

export const CURRENT_USER_STORAGE_KEY = 'pathoxpert_current_user_v6';

export type AccountStorageDomain =
  | 'patients'
  | 'doctors'
  | 'tests'
  | 'reports'
  | 'settings'
  | 'collection_centres'
  | 'license'
  | 'used_keys'
  | 'role'
  | 'lang'
  | 'users'
  | 'profile_completed'
  | 'user_data';

export const ACCOUNT_STORAGE_DOMAINS: readonly AccountStorageDomain[] = [
  'patients',
  'doctors',
  'tests',
  'reports',
  'settings',
  'collection_centres',
  'license',
  'used_keys',
  'role',
  'lang',
  'users',
  'profile_completed',
  'user_data',
] as const;

const ACCOUNT_STORAGE_KEY_PREFIX = 'pathoxpert_v7_';

const UNSCOPED_LEGACY_V6_KEYS: readonly string[] = [
  'pathoxpert_patients_v6',
  'pathoxpert_doctors_v6',
  'pathoxpert_tests_v6',
  'pathoxpert_reports_v6',
  'pathoxpert_settings_v6',
  'pathoxpert_collection_centres_v6',
  'pathoxpert_license_v6',
  'pathoxpert_used_keys_v6',
  'pathoxpert_user_role_v6',
  'pathoxpert_lang_v6',
  'pathoxpert_users_v6',
  'pathoxpert_profile_completed',
] as const;

/**
 * Resolves a provably collision-safe, Express-user-scoped localStorage key.
 * Because `domain` contains no `::` and `encodeURIComponent(id)` encodes `:` as `%3A`,
 * distinct `(domain, expressUserId)` pairs can NEVER collide.
 * Returns null whenever no authenticated Express user ID is provided.
 */
export function getUserScopedStorageKey(
  domain: AccountStorageDomain,
  expressUserId?: string | null
): string | null {
  const trimmed = typeof expressUserId === 'string' ? expressUserId.trim() : '';
  if (!trimmed) return null;
  return `${ACCOUNT_STORAGE_KEY_PREFIX}${domain}::${encodeURIComponent(trimmed)}`;
}

export function getUserScopedStorageItem(
  domain: AccountStorageDomain,
  expressUserId?: string | null
): string | null {
  if (typeof localStorage === 'undefined') return null;
  const key = getUserScopedStorageKey(domain, expressUserId);
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setUserScopedStorageItem(
  domain: AccountStorageDomain,
  value: string,
  expressUserId?: string | null
): boolean {
  const key = getUserScopedStorageKey(domain, expressUserId);
  if (!key) return false;
  return safeSetStorageItem(key, value, expressUserId);
}

export function removeUserScopedStorageItem(
  domain: AccountStorageDomain,
  expressUserId?: string | null
): boolean {
  if (typeof localStorage === 'undefined') return false;
  const key = getUserScopedStorageKey(domain, expressUserId);
  if (!key) return false;
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes ONLY the specified Express user's scoped v7 localStorage entries.
 * Never removes another user's scoped keys or any pre-existing unscoped legacy v6 keys.
 */
export function clearAllUserScopedStorage(expressUserId?: string | null): void {
  if (typeof localStorage === 'undefined') return;
  const trimmed = typeof expressUserId === 'string' ? expressUserId.trim() : '';
  if (!trimmed) return;
  for (const domain of ACCOUNT_STORAGE_DOMAINS) {
    removeUserScopedStorageItem(domain, trimmed);
  }
}

/**
 * Read-only diagnostic helper: lists any pre-existing unscoped legacy v6 keys present
 * in localStorage without reading, mutating, or deleting their contents.
 */
export function detectUnscopedLegacyStorageKeys(): string[] {
  if (typeof localStorage === 'undefined') return [];
  const found: string[] = [];
  for (const legacyKey of UNSCOPED_LEGACY_V6_KEYS) {
    try {
      if (localStorage.getItem(legacyKey) !== null) {
        found.push(legacyKey);
      }
    } catch {}
  }
  return found;
}

/**
 * Canonical reader for the currently authenticated Express lab user profile.
 * Requires an active non-super_admin Express session token and validates a non-empty Express `id`.
 * Never reads legacy `'pathoxpert_current_user'`, and never substitutes `firebaseUid` or email.
 */
export function getStoredAuthenticatedExpressUser<
  T extends { id?: string } = { id: string; [key: string]: any }
>(): T | null {
  if (typeof window === 'undefined') return null;
  if (!getAuthToken() || getStoredPrincipalType() === 'super_admin') return null;
  try {
    const raw =
      (typeof localStorage !== 'undefined' ? localStorage.getItem(CURRENT_USER_STORAGE_KEY) : null) ||
      (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(CURRENT_USER_STORAGE_KEY) : null);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string' || !parsed.id.trim()) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

/**
 * Returns the authenticated Express user ID for the active session, or null when
 * unauthenticated, logged out, super_admin, or missing a valid Express user ID.
 */
export function getAuthenticatedExpressUserId(): string | null {
  const user = getStoredAuthenticatedExpressUser();
  return user?.id ? user.id.trim() : null;
}

/**
 * Persists or clears the canonical authenticated Express user pointer across
 * localStorage / sessionStorage matching the active session persistence mode.
 */
export function setStoredAuthenticatedExpressUser(
  user: { id?: string; [key: string]: any } | null,
  remember?: boolean
): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CURRENT_USER_STORAGE_KEY);
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(CURRENT_USER_STORAGE_KEY);
    }
    if (!user || typeof user.id !== 'string' || !user.id.trim()) {
      return;
    }
    let useLocal = remember;
    if (useLocal === undefined) {
      const hasLocalToken =
        typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('pathoxpert_auth_token_v1'));
      const hasSessionToken =
        typeof sessionStorage !== 'undefined' && Boolean(sessionStorage.getItem('pathoxpert_auth_token_v1'));
      useLocal = hasLocalToken || !hasSessionToken;
    }
    const serialized = JSON.stringify(user);
    if (useLocal) {
      safeSetStorageItem(CURRENT_USER_STORAGE_KEY, serialized);
    } else if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(CURRENT_USER_STORAGE_KEY, serialized);
    }
  } catch {}
}

/**
 * Clean up ONLY strictly obsolete legacy v1-v5 cache keys from localStorage.
 * NEVER deletes auth tokens, user backups, financial year archives, cloud sync queue,
 * profile flags, license keys, scoped v7 keys, or pre-existing v6 keys.
 */
const PROTECTED_STORAGE_EXACT_KEYS = new Set<string>([
  'pathoxpert_auth_token_v1',
  'pathoxpert_principal_type_v1',
  'pathoxpert_super_admin_v1',
  'pathoxpert_cloud_sync_queue_v1',
  'pathoxpert_profile_completed',
]);

const PROTECTED_STORAGE_PREFIXES: string[] = [
  'pathoxpert_v7_',
  'pathoxpert_user_data_',
  'pathoxpert_financial_sessions_',
  'pathoxpert_session_data_',
  'pathoxpert_sync_payload_',
  'pathoxpert_cloud_sync_queue_v2_',
  'pathoxpert_sync_baseline_v1_',
  'pathoxpert_tab_recovery_v1::',
];

/**
 * Fix 1 – Local Workspace Data Protection:
 * Sensitive clinical workspace domains stored in user-scoped localStorage (`pathoxpert_v7_<domain>::<userId>`).
 * Non-clinical UI metadata (`role`, `lang`, `license`, `used_keys`, `profile_completed`) are excluded
 * from tab-closure scrubbing so UI preferences remain responsive while clinical PHI/settings are scrubbed.
 */
export const SENSITIVE_CLINICAL_STORAGE_DOMAINS: readonly AccountStorageDomain[] = [
  'patients',
  'doctors',
  'tests',
  'reports',
  'settings',
  'collection_centres',
  'users',
  'user_data',
] as const;

export const TAB_RECOVERY_MARKER_PREFIX = 'pathoxpert_tab_recovery_v1::';

export interface TabRecoveryMarker {
  userId: string;
  unloadedAt: string;
  cloudVersion?: number | null;
  hadPendingEncryptedQueue?: boolean;
  scrubbedSensitiveDomains?: boolean;
}

export function getTabRecoveryMarkerKey(expressUserId?: string | null): string | null {
  const trimmed = typeof expressUserId === 'string' ? expressUserId.trim() : '';
  if (!trimmed) return null;
  return `${TAB_RECOVERY_MARKER_PREFIX}${encodeURIComponent(trimmed)}`;
}

/**
 * Lists all distinct Express user IDs that currently have any `pathoxpert_v7_<domain>::<encodedUserId>`
 * or `pathoxpert_sync_baseline_v1_<userId>` workspace cache entry in localStorage.
 */
export function listCachedWorkspaceUserIds(): string[] {
  if (typeof localStorage === 'undefined') return [];
  const userIds = new Set<string>();
  const baselinePrefix = 'pathoxpert_sync_baseline_v1_';
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith(ACCOUNT_STORAGE_KEY_PREFIX)) {
        const sepIdx = key.indexOf('::');
        if (sepIdx > ACCOUNT_STORAGE_KEY_PREFIX.length) {
          const encodedUser = key.slice(sepIdx + 2);
          try {
            const decoded = decodeURIComponent(encodedUser).trim();
            if (decoded) userIds.add(decoded);
          } catch {}
        }
      } else if (key.startsWith(baselinePrefix)) {
        const rawId = key.slice(baselinePrefix.length).trim();
        if (rawId && rawId !== 'guest_local') {
          userIds.add(rawId);
        }
      }
    }
  } catch {}
  return Array.from(userIds);
}

/**
 * Scrubs ONLY the sensitive clinical domains and financial session data caches for a specific Express user
 * from plaintext localStorage, while preserving encrypted offline queues (`pathoxpert_cloud_sync_queue_v2_*`),
 * IndexedDB encrypted payloads (`pathoxpert_sync_payload_*`), auth session tokens, and non-sensitive UI metadata.
 */
export function clearSensitiveWorkspaceDomainsForUser(expressUserId?: string | null): number {
  if (typeof localStorage === 'undefined') return 0;
  const trimmed = typeof expressUserId === 'string' ? expressUserId.trim() : '';
  if (!trimmed) return 0;

  let removedCount = 0;
  for (const domain of SENSITIVE_CLINICAL_STORAGE_DOMAINS) {
    const key = getUserScopedStorageKey(domain, trimmed);
    if (key) {
      try {
        if (localStorage.getItem(key) !== null) {
          localStorage.removeItem(key);
          removedCount++;
        }
      } catch {}
    }
  }

  // Also scrub plaintext financial session archive snapshots and sync baseline for this user
  const financialSessionsKey = `pathoxpert_financial_sessions_${trimmed}`;
  const sessionDataPrefix = `pathoxpert_session_data_${trimmed}_`;
  const baselineKey = `pathoxpert_sync_baseline_v1_${trimmed}`;
  try {
    const extraKeysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k === financialSessionsKey || k === baselineKey || k.startsWith(sessionDataPrefix)) {
        extraKeysToRemove.push(k);
      }
    }
    for (const k of extraKeysToRemove) {
      try {
        localStorage.removeItem(k);
        removedCount++;
      } catch {}
    }
  } catch {}

  return removedCount;
}

/**
 * Purges all plaintext localStorage workspace caches belonging to any user OTHER than `activeExpressUserId`.
 * When `activeExpressUserId` is `null` or empty (e.g. on logout, unauthenticated startup, or Super Admin switch),
 * purges ALL users' plaintext workspace caches so no previous user's clinical data remains accessible in localStorage
 * on a shared workstation.
 *
 * Strictly preserves:
 * - Encrypted offline sync queue metadata (`pathoxpert_cloud_sync_queue_v2_<userId>`)
 * - Encrypted IndexedDB queue payloads (`pathoxpert_sync_payload_<userId>_*`)
 * - Pre-existing unscoped legacy v6 keys (`UNSCOPED_LEGACY_V6_KEYS`)
 * - Active auth tokens (`pathoxpert_auth_token_v1`, etc.)
 */
export function purgeInactiveUserWorkspaceCaches(
  activeExpressUserId?: string | null,
  options?: { includeIndexedDbAssets?: boolean }
): { purgedUserIds: string[]; purgedKeyCount: number } {
  if (typeof localStorage === 'undefined') {
    return { purgedUserIds: [], purgedKeyCount: 0 };
  }

  const activeId = typeof activeExpressUserId === 'string' ? activeExpressUserId.trim() : '';
  const activeEncoded = activeId ? encodeURIComponent(activeId) : '';
  const purgedUsers = new Set<string>();
  const keysToRemove: string[] = [];

  const baselinePrefix = 'pathoxpert_sync_baseline_v1_';
  const finSessionsPrefix = 'pathoxpert_financial_sessions_';
  const finDataPrefix = 'pathoxpert_session_data_';

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      // Never touch encrypted offline sync queues or legacy v6 keys
      if (
        key.startsWith('pathoxpert_cloud_sync_queue_v2_') ||
        key.startsWith('pathoxpert_sync_payload_') ||
        UNSCOPED_LEGACY_V6_KEYS.includes(key) ||
        PROTECTED_STORAGE_EXACT_KEYS.has(key)
      ) {
        continue;
      }

      if (key.startsWith(ACCOUNT_STORAGE_KEY_PREFIX)) {
        const sepIdx = key.indexOf('::');
        if (sepIdx > ACCOUNT_STORAGE_KEY_PREFIX.length) {
          const encodedOwner = key.slice(sepIdx + 2);
          if (!activeEncoded || encodedOwner !== activeEncoded) {
            keysToRemove.push(key);
            try {
              const decoded = decodeURIComponent(encodedOwner).trim();
              if (decoded) purgedUsers.add(decoded);
            } catch {}
          }
        }
        continue;
      }

      if (key.startsWith(baselinePrefix)) {
        const owner = key.slice(baselinePrefix.length).trim();
        if (!activeId || owner !== activeId) {
          keysToRemove.push(key);
          if (owner && owner !== 'guest_local') purgedUsers.add(owner);
        }
        continue;
      }

      if (key.startsWith(finSessionsPrefix)) {
        const owner = key.slice(finSessionsPrefix.length).trim();
        if (!activeId || owner !== activeId) {
          keysToRemove.push(key);
          if (owner && owner !== 'guest_local') purgedUsers.add(owner);
        }
        continue;
      }

      if (key.startsWith(finDataPrefix)) {
        const rest = key.slice(finDataPrefix.length);
        const matchesActive = activeId && rest.startsWith(`${activeId}_`);
        if (!matchesActive) {
          keysToRemove.push(key);
        }
        continue;
      }

      if (key.startsWith(TAB_RECOVERY_MARKER_PREFIX)) {
        const encodedOwner = key.slice(TAB_RECOVERY_MARKER_PREFIX.length);
        if (!activeEncoded || encodedOwner !== activeEncoded) {
          keysToRemove.push(key);
        }
        continue;
      }
    }

    for (const k of keysToRemove) {
      try {
        localStorage.removeItem(k);
      } catch {}
    }
  } catch {}

  const purgedUserIds = Array.from(purgedUsers);
  if (options?.includeIndexedDbAssets !== false && purgedUserIds.length > 0) {
    for (const uid of purgedUserIds) {
      clearUserIndexedDBAssets(uid).catch(() => {});
    }
  }

  return {
    purgedUserIds,
    purgedKeyCount: keysToRemove.length,
  };
}

/**
 * Records a lightweight non-PII tab closure recovery marker so that when the user
 * reopens the browser tab, LabNexus Pro knows whether plaintext caches were scrubbed on exit
 * and immediately hydrates from the authenticated Cloud space + encrypted offline queue.
 */
export function recordTabClosureRecoveryMarker(
  expressUserId?: string | null,
  meta?: {
    cloudVersion?: number | null;
    hadPendingEncryptedQueue?: boolean;
    scrubbedSensitiveDomains?: boolean;
  }
): boolean {
  if (typeof localStorage === 'undefined') return false;
  const trimmed = typeof expressUserId === 'string' ? expressUserId.trim() : '';
  const key = getTabRecoveryMarkerKey(trimmed);
  if (!key) return false;
  const marker: TabRecoveryMarker = {
    userId: trimmed,
    unloadedAt: new Date().toISOString(),
    cloudVersion: meta?.cloudVersion ?? null,
    hadPendingEncryptedQueue: Boolean(meta?.hadPendingEncryptedQueue),
    scrubbedSensitiveDomains: Boolean(meta?.scrubbedSensitiveDomains),
  };
  try {
    localStorage.setItem(key, JSON.stringify(marker));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads and consumes (removes) any tab closure recovery marker for the specified Express user ID.
 */
export function consumeTabRecoveryMarker(expressUserId?: string | null): TabRecoveryMarker | null {
  if (typeof localStorage === 'undefined') return null;
  const key = getTabRecoveryMarkerKey(expressUserId);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    localStorage.removeItem(key);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.userId !== 'string') {
      return null;
    }
    return parsed as TabRecoveryMarker;
  } catch {
    return null;
  }
}

/**
 * Executes deterministic browser/tab closure workspace protection:
 * 1. Always purges any inactive/orphaned users' plaintext workspace caches.
 * 2. If there is no active authenticated user or the session is ephemeral (`!isRememberedSession`,
 *    i.e. sessionStorage-only login), scrubs all plaintext workspace caches for the user on tab closure.
 * 3. If the session is remembered (`isRememberedSession`):
 *    - When online and workspace state is either synced to cloud or safely sealed in the AES-256-GCM
 *      encrypted offline queue (`canScrubPlaintextWhenOnline !== false`), scrubs sensitive clinical
 *      domains from plaintext localStorage and writes a non-PII recovery marker so reopening the tab
 *      seamlessly restores from the cloud + encrypted queue.
 *    - When offline (`!isOnline`), preserves the active user's scoped offline working cache so offline
 *      reload works without data loss, while still recording a recovery marker and purging all other users.
 */
export function handleTabClosureWorkspaceProtection(params: {
  expressUserId?: string | null;
  isOnline: boolean;
  isRememberedSession: boolean;
  hasEncryptedQueueOrSynced: boolean;
  cloudVersion?: number | null;
  pendingQueueCount?: number;
}): { scrubbed: boolean; recoveryMarkerWritten: boolean; purgedInactiveKeys: number } {
  const userId = typeof params.expressUserId === 'string' ? params.expressUserId.trim() : '';

  if (!userId) {
    const purged = purgeInactiveUserWorkspaceCaches(null, { includeIndexedDbAssets: false });
    return {
      scrubbed: purged.purgedKeyCount > 0,
      recoveryMarkerWritten: false,
      purgedInactiveKeys: purged.purgedKeyCount,
    };
  }

  // Always purge any other user's orphaned caches first
  const purgedOther = purgeInactiveUserWorkspaceCaches(userId, { includeIndexedDbAssets: false });

  if (!params.isRememberedSession) {
    // Ephemeral sessionStorage session dies when the tab/browser closes -> scrub all plaintext caches
    clearAllUserScopedStorage(userId);
    clearSensitiveWorkspaceDomainsForUser(userId);
    clearUserIndexedDBAssets(userId).catch(() => {});
    return {
      scrubbed: true,
      recoveryMarkerWritten: false,
      purgedInactiveKeys: purgedOther.purgedKeyCount,
    };
  }

  if (params.isOnline && params.hasEncryptedQueueOrSynced) {
    // Workspace is safely stored in cloud and/or AES-256-GCM encrypted offline queue:
    // scrub plaintext clinical PHI from localStorage and write non-PII tab recovery marker.
    const removed = clearSensitiveWorkspaceDomainsForUser(userId);
    clearUserIndexedDBAssets(userId).catch(() => {});
    const markerWritten = recordTabClosureRecoveryMarker(userId, {
      cloudVersion: params.cloudVersion ?? null,
      hadPendingEncryptedQueue: (params.pendingQueueCount || 0) > 0,
      scrubbedSensitiveDomains: true,
    });
    return {
      scrubbed: removed > 0,
      recoveryMarkerWritten: markerWritten,
      purgedInactiveKeys: purgedOther.purgedKeyCount,
    };
  }

  // Offline remembered session: keep active user's offline working cache intact so cold offline reload works,
  // and write recovery marker so next online session verifies continuity.
  const markerWritten = recordTabClosureRecoveryMarker(userId, {
    cloudVersion: params.cloudVersion ?? null,
    hadPendingEncryptedQueue: (params.pendingQueueCount || 0) > 0,
    scrubbedSensitiveDomains: false,
  });
  return {
    scrubbed: false,
    recoveryMarkerWritten: markerWritten,
    purgedInactiveKeys: purgedOther.purgedKeyCount,
  };
}

const OBSOLETE_LEGACY_CACHE_KEYS = new Set<string>([
  'pathoxpert_patients_v1', 'pathoxpert_doctors_v1', 'pathoxpert_reports_v1', 'pathoxpert_tests_v1', 'pathoxpert_users_v1',
  'pathoxpert_tests_v2', 'pathoxpert_patients_v2', 'pathoxpert_doctors_v2', 'pathoxpert_reports_v2',
  'pathoxpert_patients_v3', 'pathoxpert_doctors_v3', 'pathoxpert_reports_v3', 'pathoxpert_users_v3', 'pathoxpert_current_user_v3',
  'pathoxpert_settings_v3', 'pathoxpert_user_role_v3',
  'pathoxpert_patients_v4', 'pathoxpert_doctors_v4', 'pathoxpert_reports_v4', 'pathoxpert_tests_v4', 'pathoxpert_users_v4',
  'pathoxpert_current_user_v4', 'pathoxpert_settings_v4', 'pathoxpert_user_role_v4',
  'pathoxpert_patients_v5', 'pathoxpert_reports_v5', 'pathoxpert_users_v5', 'pathoxpert_current_user_v5',
]);

export function purgeRedundantStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      if (
        PROTECTED_STORAGE_EXACT_KEYS.has(key) ||
        PROTECTED_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
        key.endsWith('_v6') ||
        key.includes('license') ||
        key.includes('users')
      ) {
        continue;
      }

      if (OBSOLETE_LEGACY_CACHE_KEYS.has(key)) {
        keysToRemove.push(key);
      }
    }

    keysToRemove.forEach((k) => {
      try {
        localStorage.removeItem(k);
      } catch {}
    });
  } catch {}
}

/**
 * Safely persists data to localStorage with automatic QuotaExceeded recovery
 * and user-scoped IndexedDB offloading for massive assets.
 */
export function safeSetStorageItem(key: string, value: string, userId?: string | null): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;

  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err: any) {
    const isQuotaError =
      err?.name === 'QuotaExceededError' ||
      err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err?.code === 22 ||
      err?.code === 1014;

    if (!isQuotaError) {
      console.warn(`[Storage] Failed to save key "${key}":`, err);
      return false;
    }

    console.warn(`[Storage] Quota exceeded while saving "${key}". Initiating recovery...`);

    // Step 1: Purge old and redundant keys
    purgeRedundantStorage();

    // Step 2: Retry saving
    try {
      localStorage.setItem(key, value);
      console.info(`[Storage] Recovery successful: saved "${key}" after storage cleanup.`);
      return true;
    } catch {
      // Step 3: If still failing and key is SETTINGS, extract large assets to user-scoped IndexedDB
      if (key.includes('settings')) {
        try {
          const parsed = JSON.parse(value);
          const letterhead =
            parsed.letterheadUrl ||
            parsed.detailedReportSettings?.header?.letterheadUrl ||
            parsed.detailedPageSetup?.headerFooter?.letterheadUrl;

          if (letterhead && typeof letterhead === 'string' && letterhead.length > 500) {
            const idbKey = getLetterheadIndexedDbKey(userId);
            if (idbKey) {
              setIndexedDBItem(idbKey, letterhead).catch(() => {});

              const leanSettings = { ...parsed };
              leanSettings.letterheadUrl = '__INDEXED_DB__';
              if (leanSettings.detailedReportSettings?.header) {
                leanSettings.detailedReportSettings.header.letterheadUrl = '__INDEXED_DB__';
              }
              if (leanSettings.detailedPageSetup?.headerFooter) {
                leanSettings.detailedPageSetup.headerFooter.letterheadUrl = '__INDEXED_DB__';
              }

              try {
                localStorage.setItem(key, JSON.stringify(leanSettings));
                console.info(`[Storage] Settings saved successfully by offloading letterhead to IndexedDB (${idbKey}).`);
                return true;
              } catch (innerErr) {
                console.warn('[Storage] Failed to save even lean settings:', innerErr);
              }
            }
          }
        } catch {}
      }

      console.warn(`[Storage] Could not persist key "${key}" to localStorage due to browser storage limits.`);
      return false;
    }
  }
}
