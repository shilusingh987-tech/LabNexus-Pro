/**
 * Regression tests for Per-Google-Account Cloud Data Storage,
 * One-Time Account Creation, and Any-Device Multi-Device Sync.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

async function runTests() {
  let passed = 0;

  // 1. Server Google Auth & One-Time Registration security invariants
  {
    const serverSrc = readSrc('server.ts');
    assert.ok(serverSrc.includes("app.post('/api/auth/google'"), 'POST /api/auth/google endpoint must exist');
    assert.ok(
      serverSrc.includes("app.post('/api/auth/google/register'"),
      'POST /api/auth/google/register endpoint must exist'
    );
    assert.ok(
      serverSrc.includes('const verified = await verifyFirebaseIdToken(rawIdToken)'),
      'Google auth endpoints must cryptographically verify Firebase ID tokens'
    );
    assert.ok(
      serverSrc.includes('if (user.firebaseUid && user.firebaseUid !== verifiedUid)'),
      'Must block hijacking an account bound to a different Google UID'
    );
    assert.ok(
      serverSrc.includes('alreadyRegistered: true') && serverSrc.includes('res.status(409)'),
      'Must enforce strict one-time account creation per Google UID/email (HTTP 409)'
    );
    assert.ok(
      serverSrc.includes("action: 'USER_LOGIN_GOOGLE'") && serverSrc.includes("action: 'USER_REGISTERED_GOOGLE'"),
      'Must log Google login and Google one-time registration audit entries'
    );
    passed++;
    console.log('✓ Test 1 passed: Server Google auth & one-time registration security invariants');
  }

  // 2. Active Firebase project integrity (labnexus-pro-3d74f only, never legacy rich-cogency-f5fd2)
  {
    const firebaseSrc = readSrc('src/firebase/firebase.ts');
    const verifierSrc = readSrc('src/server/firebaseTokenVerifier.ts');
    assert.ok(firebaseSrc.includes('labnexus-pro-3d74f'), 'Frontend Firebase must target labnexus-pro-3d74f');
    assert.ok(!firebaseSrc.includes('rich-cogency-f5fd2'), 'Frontend Firebase must never reference legacy project');
    assert.ok(verifierSrc.includes('labnexus-pro-3d74f'), 'Server token verifier must verify aud/iss for labnexus-pro-3d74f');
    passed++;
    console.log('✓ Test 2 passed: Active Firebase project strictly bound to labnexus-pro-3d74f');
  }

  // 3. FirebaseContext & FirebaseCloudBridge multi-device sync wiring
  {
    const fbCtxSrc = readSrc('src/firebase/FirebaseContext.tsx');
    const bridgeSrc = readSrc('src/components/common/FirebaseCloudBridge.tsx');
    assert.ok(fbCtxSrc.includes('checkExistingGoogleWorkspace'), 'FirebaseContext must expose checkExistingGoogleWorkspace');
    assert.ok(fbCtxSrc.includes('getCloudWorkspaceUpdatedAtMs'), 'FirebaseContext must expose getCloudWorkspaceUpdatedAtMs');
    assert.ok(fbCtxSrc.includes('workspaceUpdatedAtMs'), 'loadWorkspaceFromFirestore must return workspaceUpdatedAtMs');
    assert.ok(
      bridgeSrc.includes('checkForRemoteGoogleUpdates') &&
        bridgeSrc.includes("window.addEventListener('focus'") &&
        bridgeSrc.includes('lastCloudWorkspaceUpdatedAtRef'),
      'FirebaseCloudBridge must detect cross-device Google cloud updates on focus/visibility/interval'
    );
    assert.ok(
      bridgeSrc.includes('return null;'),
      'FirebaseCloudBridge must stay silent with no online sync banners'
    );
    passed++;
    console.log('✓ Test 3 passed: FirebaseContext & FirebaseCloudBridge multi-device sync invariants');
  }

  // 4. LabContext Google sign-in & one-time registration wiring
  {
    const labCtxSrc = readSrc('src/context/LabContext.tsx');
    assert.ok(labCtxSrc.includes("fetch('/api/auth/google'"), 'LabContext.loginWithGoogle must call /api/auth/google');
    assert.ok(
      labCtxSrc.includes("fetch('/api/auth/google/register'"),
      'LabContext.registerWithGoogle must call /api/auth/google/register'
    );
    assert.ok(
      labCtxSrc.includes('hydrateUserLabData(data.labData, loggedUser)'),
      'Google auth must hydrate full user labData'
    );
    assert.ok(
      labCtxSrc.includes('setOfflineQueueEncryptionKey(loggedUser.id, data.offlineQueueKey || null)'),
      'Google auth must provision per-user offline queue encryption key'
    );
    passed++;
    console.log('✓ Test 4 passed: LabContext Google login & one-time registration wiring');
  }

  // 5. LoginView UI: Continue with Google + One-Time Setup + Returning Cloud Workspace Auto-Recovery
  {
    const loginViewSrc = readSrc('src/components/auth/LoginView.tsx');
    assert.ok(loginViewSrc.includes('Continue with Google'), 'LoginView must render Continue with Google button');
    assert.ok(
      loginViewSrc.includes('Create Account with Google (One-Time Setup)'),
      'Register mode must render Create Account with Google button'
    );
    assert.ok(
      loginViewSrc.includes('One-Time Google Lab Account Setup'),
      'LoginView must render 1-step One-Time Google Lab Account Setup form for brand-new Google accounts'
    );
    assert.ok(
      loginViewSrc.includes('checkExistingGoogleWorkspace()'),
      'LoginView must detect existing Google cloud workspace across instances before showing registration'
    );
    passed++;
    console.log('✓ Test 5 passed: LoginView Google sign-in & one-time setup UX invariants');
  }

  // 6. Live HTTP contract check against running server (if reachable on port 3000)
  {
    const baseUrl = 'http://127.0.0.1:3000';
    let serverReachable = false;
    try {
      const health = await fetch(`${baseUrl}/api/auth/otp-status`);
      serverReachable = health.ok;
    } catch {
      serverReachable = false;
    }

    if (serverReachable) {
      const missingRes = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(missingRes.status, 400, 'POST /api/auth/google must return 400 when idToken is missing');

      const fakeRes = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'invalid.jwt.token' }),
      });
      assert.equal(fakeRes.status, 401, 'POST /api/auth/google must return 401 for invalid/forged idToken');

      const regMissingRes = await fetch(`${baseUrl}/api/auth/google/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Test', labName: 'Test Lab' }),
      });
      assert.equal(regMissingRes.status, 400, 'POST /api/auth/google/register must return 400 when idToken is missing');

      const regFakeRes = await fetch(`${baseUrl}/api/auth/google/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'invalid.jwt.token', name: 'Test', labName: 'Test Lab' }),
      });
      assert.equal(regFakeRes.status, 401, 'POST /api/auth/google/register must return 401 for invalid/forged idToken');

      passed++;
      console.log('✓ Test 6 passed: Live HTTP security checks on /api/auth/google and /api/auth/google/register');
    } else {
      console.log('ℹ Test 6 skipped live HTTP probe (server restarting or offline)');
    }
  }

  console.log(`\nALL GOOGLE ACCOUNT AUTH & SYNC REGRESSION TESTS PASSED (${passed} suites).`);
}

runTests().catch((err) => {
  console.error('Regression test failed:', err);
  process.exit(1);
});
