/**
 * Regression tests for owner-only filesystem permissions (0o700 dirs, 0o600 files)
 * across storagePermissions.ts, server.ts, dataProtectionService.ts, and superAdminRoutes.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  PRIVATE_DIR_MODE,
  PRIVATE_FILE_MODE,
  copyPrivateFile,
  enforcePrivateDirPermissions,
  enforcePrivateFilePermissions,
  ensurePrivateDirectory,
  hardenExistingPrivateTree,
  isPosixPlatform,
  writePrivateFile,
} from '../src/server/storagePermissions.ts';
import {
  createVerifiedDiskSnapshot,
  testRestoreInStaging,
} from '../src/server/dataProtectionService.ts';
import { generateSessionToken, hashToken } from '../src/server/authSecurity.ts';

const ROOT = process.cwd();

function getPosixMode(targetPath: string): number {
  return fs.statSync(targetPath).mode & 0o777;
}

async function runTests() {
  let passed = 0;

  // 1. Static source guard: ensure 0o666 and 0o777 never return in server storage files
  {
    const guardedFiles = [
      'src/server/storagePermissions.ts',
      'server.ts',
      'src/server/dataProtectionService.ts',
      'src/server/superAdminRoutes.ts',
    ];
    for (const relPath of guardedFiles) {
      const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.equal(
        /0o(?:666|777)/.test(src),
        false,
        `${relPath} must not contain permissive 0o666 or 0o777 modes`
      );
      assert.equal(
        /['"]0(?:666|777)['"]/.test(src),
        false,
        `${relPath} must not contain string '0666' or '0777' modes`
      );
    }
    passed++;
    console.log('✓ Test 1 passed: Zero 0o666/0o777 permissive modes in server storage modules');
  }

  // 2. Windows platform guard: skip POSIX chmod cleanly on win32 without throwing or invoking chmodSync
  {
    assert.equal(isPosixPlatform('win32'), false);
    assert.equal(isPosixPlatform('linux'), true);
    assert.equal(isPosixPlatform('darwin'), true);

    const tmpWinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labnexus-win-skip-'));
    const origChmodSync = fs.chmodSync;
    let chmodCalls = 0;
    try {
      (fs as any).chmodSync = () => {
        chmodCalls++;
        throw new Error('POSIX chmod must not be called on Windows');
      };

      const nestedWinDir = path.join(tmpWinDir, 'nested', 'dir');
      ensurePrivateDirectory(nestedWinDir, 'win32');
      enforcePrivateDirPermissions(nestedWinDir, 'win32');

      const winFile = path.join(nestedWinDir, 'db.json');
      writePrivateFile(winFile, '{"ok":true}', 'utf8', 'win32');
      enforcePrivateFilePermissions(winFile, 'win32');

      const winCopy = path.join(nestedWinDir, 'db.json.bak');
      copyPrivateFile(winFile, winCopy, 'win32');
      hardenExistingPrivateTree(tmpWinDir, { includeRoot: true, platform: 'win32' });

      assert.equal(chmodCalls, 0, 'Zero chmodSync calls may happen when platform is win32');
      assert.equal(fs.readFileSync(winCopy, 'utf8'), '{"ok":true}');
    } finally {
      (fs as any).chmodSync = origChmodSync;
      fs.rmSync(tmpWinDir, { recursive: true, force: true });
    }
    passed++;
    console.log('✓ Test 2 passed: Windows platform cleanly skips POSIX chmod');
  }

  // 3. Permission failures must NEVER be silently ignored
  {
    const missingPath = path.join(os.tmpdir(), `labnexus-nonexistent-${Date.now()}`);
    assert.throws(
      () => enforcePrivateFilePermissions(missingPath, 'linux'),
      /Failed to set private file permissions \(0600\)/
    );
    assert.throws(
      () => enforcePrivateDirPermissions(missingPath, 'linux'),
      /Failed to set private directory permissions \(0700\)/
    );

    const tmpErrDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labnexus-perm-err-'));
    const origChmodSync = fs.chmodSync;
    try {
      const targetFile = path.join(tmpErrDir, 'secret.json');
      fs.writeFileSync(targetFile, '{}', 'utf8');
      (fs as any).chmodSync = () => {
        const err: NodeJS.ErrnoException = new Error('EPERM: operation not permitted');
        err.code = 'EPERM';
        throw err;
      };
      assert.throws(
        () => enforcePrivateFilePermissions(targetFile, 'linux'),
        /Failed to set private file permissions \(0600\).*EPERM/
      );
      assert.throws(
        () => writePrivateFile(targetFile, '{}', 'utf8', 'linux'),
        /Failed to set private file permissions \(0600\).*EPERM/
      );
    } finally {
      (fs as any).chmodSync = origChmodSync;
      fs.rmSync(tmpErrDir, { recursive: true, force: true });
    }
    passed++;
    console.log('✓ Test 3 passed: Permission failures throw explicit errors and are never silently ignored');
  }

  // 4. POSIX-only runtime permission checks (skipped explicitly on Windows)
  if (process.platform === 'win32') {
    console.log('ℹ Test 4-6 skipped POSIX chmod mode verification on Windows (win32)');
  } else {
    assert.equal(PRIVATE_DIR_MODE, 0o700);
    assert.equal(PRIVATE_FILE_MODE, 0o600);

    // 4a. Helper unit test: new & pre-existing loose directories/files tighten to 0700 / 0600
    const tmpHelperDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labnexus-perm-helper-'));
    try {
      const looseDir = path.join(tmpHelperDir, 'existing-loose-dir');
      fs.mkdirSync(looseDir, { mode: 0o755 });
      fs.chmodSync(looseDir, 0o755);
      const looseFile = path.join(looseDir, 'existing.json');
      fs.writeFileSync(looseFile, '{"test":1}', { mode: 0o644 });
      fs.chmodSync(looseFile, 0o644);

      ensurePrivateDirectory(looseDir);
      assert.equal(getPosixMode(looseDir), 0o700, 'Existing directory must tighten to 0700');

      writePrivateFile(looseFile, '{"test":2}', 'utf8');
      assert.equal(getPosixMode(looseFile), 0o600, 'Existing file must tighten to 0600');

      const deepNewDir = path.join(looseDir, 'nested-a', 'nested-b');
      ensurePrivateDirectory(deepNewDir);
      assert.equal(getPosixMode(path.join(looseDir, 'nested-a')), 0o700, 'Intermediate created dir must be 0700');
      assert.equal(getPosixMode(deepNewDir), 0o700, 'Leaf created dir must be 0700');

      const copiedFile = path.join(deepNewDir, 'copy.pdf');
      copyPrivateFile(looseFile, copiedFile);
      assert.equal(getPosixMode(copiedFile), 0o600, 'Copied file must be 0600');

      // Harden tree over previously loose files/subdirs
      const treeRoot = path.join(tmpHelperDir, 'tree');
      const treeSub = path.join(treeRoot, 'sub');
      fs.mkdirSync(treeSub, { recursive: true, mode: 0o755 });
      fs.chmodSync(treeRoot, 0o755);
      fs.chmodSync(treeSub, 0o755);
      const treeFile = path.join(treeSub, 'sample.bak');
      fs.writeFileSync(treeFile, 'bak', { mode: 0o644 });
      fs.chmodSync(treeFile, 0o644);

      hardenExistingPrivateTree(treeRoot, { includeRoot: true });
      assert.equal(getPosixMode(treeRoot), 0o700);
      assert.equal(getPosixMode(treeSub), 0o700);
      assert.equal(getPosixMode(treeFile), 0o600);
    } finally {
      fs.rmSync(tmpHelperDir, { recursive: true, force: true });
    }
    passed++;
    console.log('✓ Test 4 passed (POSIX): Helper enforces 0700 dirs and 0600 files on new & existing paths');

    // 4b. dataProtectionService.ts: backups, rollbacks, manifests, copied PDFs, and staging restore
    const tmpProtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labnexus-perm-protection-'));
    try {
      const dbFile = path.join(tmpProtDir, 'db.json');
      const bakFile = path.join(tmpProtDir, 'db.json.bak');
      const pdfsDir = path.join(tmpProtDir, 'canonical-pdfs');
      fs.mkdirSync(pdfsDir, { mode: 0o755 });
      fs.chmodSync(pdfsDir, 0o755);

      const sampleDb: any = {
        users: [{ id: 'usr-perm-1', name: 'Test Lab', mobile: '9800000001', active: true }],
        admin: null,
        userSessions: [],
        auditLogs: [],
        userLabData: {
          'usr-perm-1': {
            patients: [{ id: 'p-1', name: 'Synthetic Patient', active: true }],
            doctors: [],
            tests: [],
            reports: [],
          },
        },
      };
      writePrivateFile(dbFile, JSON.stringify(sampleDb, null, 2), 'utf8');
      writePrivateFile(bakFile, JSON.stringify(sampleDb, null, 2), 'utf8');
      const srcPdf = path.join(pdfsDir, 'rep-001.pdf');
      const fakePdf = Buffer.from('%PDF-1.4\n' + '0'.repeat(900));
      writePrivateFile(srcPdf, fakePdf);

      const bkpSnap = createVerifiedDiskSnapshot({
        db: sampleDb,
        dbFile,
        canonicalPdfsDir: pdfsDir,
        dataDir: tmpProtDir,
        targetSubdir: 'backups',
        reason: 'POSIX Permission Test Backup',
      });

      assert.equal(getPosixMode(path.join(tmpProtDir, 'backups')), 0o700, 'backups/ dir must be 0700');
      assert.equal(getPosixMode(bkpSnap.snapshotDir), 0o700, 'backup snapshot dir must be 0700');
      assert.equal(getPosixMode(path.join(bkpSnap.snapshotDir, 'canonical-pdfs')), 0o700, 'snapshot canonical-pdfs dir must be 0700');
      assert.equal(getPosixMode(path.join(bkpSnap.snapshotDir, 'db.json')), 0o600, 'snapshot db.json must be 0600');
      assert.equal(getPosixMode(path.join(bkpSnap.snapshotDir, 'db.json.bak')), 0o600, 'snapshot db.json.bak must be 0600');
      assert.equal(getPosixMode(path.join(bkpSnap.snapshotDir, 'manifest.json')), 0o600, 'snapshot manifest.json must be 0600');
      assert.equal(getPosixMode(path.join(bkpSnap.snapshotDir, 'canonical-pdfs', 'rep-001.pdf')), 0o600, 'copied snapshot PDF must be 0600');

      const rbSnap = createVerifiedDiskSnapshot({
        db: sampleDb,
        dbFile,
        canonicalPdfsDir: pdfsDir,
        dataDir: tmpProtDir,
        targetSubdir: 'rollbacks',
        reason: 'POSIX Permission Test Rollback',
      });
      assert.equal(getPosixMode(path.join(tmpProtDir, 'rollbacks')), 0o700, 'rollbacks/ dir must be 0700');
      assert.equal(getPosixMode(rbSnap.snapshotDir), 0o700, 'rollback snapshot dir must be 0700');
      assert.equal(getPosixMode(path.join(rbSnap.snapshotDir, 'db.json')), 0o600, 'rollback db.json must be 0600');

      const stagingRes = testRestoreInStaging({
        payload: {
          format: 'LabNexusPro_Full_Backup_Bundle_v1',
          database: sampleDb,
          canonicalPdfs: [
            {
              filename: 'rep-001.pdf',
              sizeBytes: fakePdf.length,
              sha256: bkpSnap.manifest.pdfFiles[0].sha256,
              contentBase64: fakePdf.toString('base64'),
            },
          ],
        },
        stagingBaseDir: path.join(tmpProtDir, 'staging'),
      });
      assert.equal(stagingRes.success, true);
      assert.equal(getPosixMode(path.join(tmpProtDir, 'staging')), 0o700, 'staging/ dir must be 0700');
      assert.equal(getPosixMode(stagingRes.stagingPath), 0o700, 'staging instance dir must be 0700');
      assert.equal(getPosixMode(path.join(stagingRes.stagingPath, 'canonical-pdfs')), 0o700, 'staging canonical-pdfs dir must be 0700');
      assert.equal(getPosixMode(path.join(stagingRes.stagingPath, 'db.json')), 0o600, 'staging db.json must be 0600');
      assert.equal(getPosixMode(path.join(stagingRes.stagingPath, 'db.json.bak')), 0o600, 'staging db.json.bak must be 0600');
      assert.equal(getPosixMode(path.join(stagingRes.stagingPath, 'staging-report.json')), 0o600, 'staging-report.json must be 0600');
      assert.equal(getPosixMode(path.join(stagingRes.stagingPath, 'canonical-pdfs', 'rep-001.pdf')), 0o600, 'staging PDF must be 0600');
    } finally {
      fs.rmSync(tmpProtDir, { recursive: true, force: true });
    }
    passed++;
    console.log('✓ Test 5 passed (POSIX): Backups, rollbacks, manifests, staging & copied PDFs enforce 0700/0600');

    // 4c. server.ts full integration test: pre-existing loose files + live DB write + tenant PDF upload
    const tmpServerDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labnexus-perm-server-'));
    try {
      const { rawToken, tokenHash } = generateSessionToken();
      const userId = 'usr-perm-srv-1';
      const preExistingDb = {
        users: [
          {
            id: userId,
            accountId: 'LN-PERM-001',
            name: 'Permission Test Lab',
            email: 'perm-test@labnexus.test',
            emailVerified: true,
            mobile: '9800001234',
            role: 'Administrator',
            active: true,
            status: 'active',
            createdAt: '2026-12-18T00:00:00.000Z',
          },
        ],
        admin: null,
        userSessions: [
          {
            tokenHash,
            principalType: 'user',
            principalId: userId,
            createdAt: '2026-12-18T00:00:00.000Z',
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          },
        ],
        auditLogs: [],
        userLabData: {
          [userId]: {
            patients: [],
            doctors: [],
            tests: [],
            reports: [],
            version: 1,
          },
        },
      };

      // Pre-create loose 0755 directories and 0644 files (db, bak, tmp, corrupt recovery copy, tenant PDF)
      const preCanonicalDir = path.join(tmpServerDataDir, 'canonical-pdfs');
      const preTenantDir = path.join(preCanonicalDir, userId);
      fs.mkdirSync(preTenantDir, { recursive: true, mode: 0o755 });
      fs.chmodSync(tmpServerDataDir, 0o755);
      fs.chmodSync(preCanonicalDir, 0o755);
      fs.chmodSync(preTenantDir, 0o755);

      const dbPath = path.join(tmpServerDataDir, 'db.json');
      const bakPath = path.join(tmpServerDataDir, 'db.json.bak');
      const tmpCopyPath = path.join(tmpServerDataDir, 'db.json.tmp.123');
      const corruptCopyPath = path.join(tmpServerDataDir, 'db.json.corrupt.123');
      const prePdfPath = path.join(preTenantDir, 'rep-existing.pdf');

      for (const [p, data] of [
        [dbPath, JSON.stringify(preExistingDb, null, 2)],
        [bakPath, JSON.stringify(preExistingDb, null, 2)],
        [tmpCopyPath, '{}'],
        [corruptCopyPath, '{bad'],
        [prePdfPath, '%PDF-1.4\n' + 'A'.repeat(900)],
      ] as const) {
        fs.writeFileSync(p, data, { mode: 0o644 });
        fs.chmodSync(p, 0o644);
      }

      process.env.PATHOXPERT_DATA_DIR = tmpServerDataDir;
      process.env.PATHOXPERT_NO_AUTO_START = '1';
      process.env.NODE_ENV = 'production';
      const { startServer } = await import('../server.ts');
      const { server } = await startServer({
        port: 0,
        host: '127.0.0.1',
        dataDir: tmpServerDataDir,
        distDir: tmpServerDataDir,
      });
      try {
        // Pre-existing paths must now be hardened to 0700 / 0600
        assert.equal(getPosixMode(tmpServerDataDir), 0o700, 'DATA_DIR must be 0700');
        assert.equal(getPosixMode(preCanonicalDir), 0o700, 'CANONICAL_PDFS_DIR must be 0700');
        assert.equal(getPosixMode(preTenantDir), 0o700, 'Existing tenant PDF dir must be 0700');
        assert.equal(getPosixMode(dbPath), 0o600, 'Existing db.json must be 0600');
        assert.equal(getPosixMode(bakPath), 0o600, 'Existing db.json.bak must be 0600');
        assert.equal(getPosixMode(tmpCopyPath), 0o600, 'Existing temporary db file must be 0600');
        assert.equal(getPosixMode(corruptCopyPath), 0o600, 'Existing recovery copy must be 0600');
        assert.equal(getPosixMode(prePdfPath), 0o600, 'Existing tenant PDF must be 0600');

        const addr = server.address() as AddressInfo;
        const baseUrl = `http://127.0.0.1:${addr.port}`;

        // Trigger saveDatabase via authenticated /api/lab/save
        const syncRes = await fetch(`${baseUrl}/api/lab/save`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rawToken}`,
          },
          body: JSON.stringify({
            userId,
            expectedVersion: 1,
            patients: [{ id: 'p-srv-1', name: 'Synthetic Server Patient', regNo: 'REG-1', active: true }],
            doctors: [],
            tests: [],
            reports: [],
          }),
        });
        assert.equal(syncRes.status, 200);
        assert.equal(getPosixMode(dbPath), 0o600, 'Updated db.json after saveDatabase must be 0600');
        assert.equal(getPosixMode(bakPath), 0o600, 'Updated db.json.bak must be 0600');

        // Trigger tenant PDF upload
        const tenantPdfBytes = Buffer.from('%PDF-1.4\n' + 'B'.repeat(950));
        const pdfRes = await fetch(`${baseUrl}/api/reports/REP-NEW-9001/canonical-pdf`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rawToken}`,
          },
          body: JSON.stringify({
            base64: tenantPdfBytes.toString('base64'),
          }),
        });
        assert.equal(pdfRes.status, 200);
        const newPdfPath = path.join(preTenantDir, 'rep-new-9001.pdf');
        assert.ok(fs.existsSync(newPdfPath), 'Uploaded tenant PDF must exist');
        assert.equal(getPosixMode(preTenantDir), 0o700, 'Tenant PDF dir must stay 0700');
        assert.equal(getPosixMode(newPdfPath), 0o600, 'Uploaded tenant PDF must be 0600');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(tmpServerDataDir, { recursive: true, force: true });
    }
    passed++;
    console.log('✓ Test 6 passed (POSIX): server.ts DATA_DIR, db.json, db.json.bak, tmp/recovery copies, tenant PDF dirs & PDFs enforce 0700/0600');
  }

  console.log(`ALL STORAGE PERMISSION REGRESSION TESTS PASSED (${passed} suites).`);
}

runTests().catch((err) => {
  console.error('Storage permission regression test failed:', err);
  process.exit(1);
});
