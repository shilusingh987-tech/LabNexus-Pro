#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function readArg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function countArray(value) {
  return Array.isArray(value) ? value.length : 0;
}

function countObjectKeys(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.keys(value).length
    : 0;
}

function countFilesRecursively(dir) {
  if (!dir || !fs.existsSync(dir)) return { exists: false, files: 0, bytes: 0 };
  const stat = fs.statSync(dir);
  if (!stat.isDirectory()) return { exists: false, files: 0, bytes: 0 };

  let files = 0;
  let bytes = 0;
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) {
        const fileStat = fs.statSync(fullPath);
        files += 1;
        bytes += fileStat.size;
      }
    }
  };
  visit(dir);
  return { exists: true, files, bytes };
}

const dbPath = path.resolve(readArg('--db', path.join(process.env.PATHOXPERT_DATA_DIR || 'server-data', 'db.json')));
const pdfDir = path.resolve(readArg('--pdf-dir', path.join(path.dirname(dbPath), 'canonical-pdfs')));

if (!fs.existsSync(dbPath) || !fs.statSync(dbPath).isFile()) {
  console.error('Storage inventory stopped: database file was not found.');
  console.error('Pass an existing backup using --db <path>. No files were changed.');
  process.exit(2);
}

let db;
try {
  db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
} catch {
  console.error('Storage inventory stopped: database JSON could not be parsed. No file contents were printed or changed.');
  process.exit(3);
}

if (!db || typeof db !== 'object' || Array.isArray(db)) {
  console.error('Storage inventory stopped: unexpected database root structure. No files were changed.');
  process.exit(4);
}

const buckets = db.userLabData && typeof db.userLabData === 'object' && !Array.isArray(db.userLabData)
  ? Object.values(db.userLabData)
  : [];

const bucketCounts = {
  patients: 0,
  doctors: 0,
  tests: 0,
  reports: 0,
  financialSessions: 0,
  financialSessionArchives: 0,
  operators: 0,
  tombstones: 0,
  reportBillingAmendments: 0,
};

for (const bucket of buckets) {
  if (!bucket || typeof bucket !== 'object') continue;
  for (const key of ['patients', 'doctors', 'tests', 'reports', 'financialSessions', 'operators']) {
    bucketCounts[key] += countArray(bucket[key]);
  }
  bucketCounts.financialSessionArchives += countObjectKeys(bucket.financialSessionArchives);
  bucketCounts.tombstones += countObjectKeys(bucket.tombstones);
  bucketCounts.reportBillingAmendments += countObjectKeys(bucket.reportBillingAmendments);
}

const users = Array.isArray(db.users) ? db.users : [];
const firebaseUidCounts = new Map();
let usersWithFirebaseUid = 0;
let usersWithVerifiedEmail = 0;
let usersWithAccountId = 0;

for (const user of users) {
  if (!user || typeof user !== 'object') continue;
  const uid = typeof user.firebaseUid === 'string' ? user.firebaseUid.trim() : '';
  if (uid) {
    usersWithFirebaseUid += 1;
    firebaseUidCounts.set(uid, (firebaseUidCounts.get(uid) || 0) + 1);
  }
  if (user.emailVerified === true) usersWithVerifiedEmail += 1;
  if (typeof user.accountId === 'string' && user.accountId.trim()) usersWithAccountId += 1;
}

const duplicateFirebaseUidGroups = [...firebaseUidCounts.values()].filter((count) => count > 1).length;
const bucketsWithUserId = buckets.filter((bucket) =>
  bucket && typeof bucket.userId === 'string' && bucket.userId.trim()
).length;
const bucketsWithAccountId = buckets.filter((bucket) =>
  bucket && typeof bucket.accountId === 'string' && bucket.accountId.trim()
).length;

const report = {
  inventoryType: 'read-only-local-backup-inventory',
  database: {
    exists: true,
    bytes: fs.statSync(dbPath).size,
    users: users.length,
    usersWithFirebaseUid,
    usersWithoutFirebaseUid: Math.max(0, users.length - usersWithFirebaseUid),
    usersWithVerifiedEmail,
    usersWithAccountId,
    duplicateFirebaseUidGroups,
    userSessions: countArray(db.userSessions),
    auditLogs: countArray(db.auditLogs),
    userLicenses: countObjectKeys(db.userLicenses),
    globalLicenseUsedKeys: countObjectKeys(db.license?.usedKeys),
    publicReportIndexEntries: countObjectKeys(db.publicReportIndex),
    userLabBuckets: buckets.length,
    bucketsWithUserId,
    bucketsWithAccountId,
    bucketsWithoutExplicitOwnerMetadata: Math.max(0, buckets.length - buckets.filter((bucket) => bucket && ((typeof bucket.userId === 'string' && bucket.userId.trim()) || (typeof bucket.accountId === 'string' && bucket.accountId.trim()))).length),
    bucketRecords: bucketCounts,
  },
  canonicalPdfs: countFilesRecursively(pdfDir),
  privacy: 'Counts and byte sizes only. No record values, identifiers, file names, or paths are emitted.',
  safety: 'Read-only. No source files, backups, database records, or PDF files are modified.',
};

process.stdout.write(JSON.stringify(report, null, 2) + '\n');
