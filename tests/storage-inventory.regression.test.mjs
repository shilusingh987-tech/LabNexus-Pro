import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'labnexus-inventory-test-'));
try {
  const dataDir = path.join(tempRoot, 'server-data');
  const pdfDir = path.join(dataDir, 'canonical-pdfs');
  fs.mkdirSync(pdfDir, { recursive: true });
  fs.writeFileSync(path.join(pdfDir, 'fixture.pdf'), 'dummy-pdf-content');

  const dbPath = path.join(dataDir, 'db.json');
  const fixture = {
    users: [{ id: 'PRIVATE_USER_ID', name: 'PRIVATE_USER_NAME' }],
    userSessions: [{ tokenHash: 'PRIVATE_TOKEN_HASH' }],
    auditLogs: [{ details: 'PRIVATE_AUDIT_DETAIL' }],
    userLicenses: { 'PRIVATE_USER_ID': { isActivated: true } },
    license: { usedKeys: { 'PRIVATE_LICENSE_KEY': { key: 'PRIVATE_LICENSE_KEY' } } },
    publicReportIndex: { 'PRIVATE_REPORT_NO': {} },
    userLabData: {
      'PRIVATE_USER_ID': {
        patients: [{ name: 'PRIVATE_PATIENT_NAME' }],
        doctors: [{}],
        tests: [{ name: 'PRIVATE_TEST_NAME' }],
        reports: [{}],
        financialSessions: [{}],
        financialSessionArchives: { archiveA: {} },
        operators: [{}],
        tombstones: { deletedA: {} },
        reportBillingAmendments: { amendmentA: {} },
      },
    },
  };
  fs.writeFileSync(dbPath, JSON.stringify(fixture));

  const result = spawnSync(process.execPath, [
    'scripts/storage-inventory.mjs',
    '--db', dbPath,
    '--pdf-dir', pdfDir,
  ], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.database.users, 1);
  assert.equal(report.database.userSessions, 1);
  assert.equal(report.database.auditLogs, 1);
  assert.equal(report.database.userLicenses, 1);
  assert.equal(report.database.globalLicenseUsedKeys, 1);
  assert.equal(report.database.publicReportIndexEntries, 1);
  assert.equal(report.database.userLabBuckets, 1);
  assert.deepEqual(report.database.bucketRecords, {
    patients: 1,
    doctors: 1,
    tests: 1,
    reports: 1,
    financialSessions: 1,
    financialSessionArchives: 1,
    operators: 1,
    tombstones: 1,
    reportBillingAmendments: 1,
  });
  assert.equal(report.canonicalPdfs.files, 1);
  assert.equal(report.canonicalPdfs.bytes, Buffer.byteLength('dummy-pdf-content'));
  for (const secret of [
    'PRIVATE_USER_ID', 'PRIVATE_USER_NAME', 'PRIVATE_TOKEN_HASH',
    'PRIVATE_AUDIT_DETAIL', 'PRIVATE_LICENSE_KEY', 'PRIVATE_REPORT_NO',
    'PRIVATE_PATIENT_NAME', 'PRIVATE_TEST_NAME',
  ]) {
    assert.equal(result.stdout.includes(secret), false, `Inventory leaked a fixture value: ${secret}`);
  }

  const missing = spawnSync(process.execPath, [
    'scripts/storage-inventory.mjs',
    '--db', path.join(tempRoot, 'missing.json'),
  ], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /No files were changed/);

  console.log('READ_ONLY_STORAGE_INVENTORY_REGRESSION_PASSED');
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
