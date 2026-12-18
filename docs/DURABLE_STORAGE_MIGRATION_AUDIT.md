# Durable Storage Migration Audit

Status: architecture audit only. No runtime storage migration has been applied.

## Executive finding

The application currently has two persistence paths that serve different responsibilities. PR #15 and PR #16 add local-file recovery and permission safeguards, but do not make the backend file store durable across restarts or instances:

1. The Express backend persists account, session, licensing, audit, and a server-side lab-workspace copy in a local `db.json` file.
2. The browser Firebase client independently syncs the signed-in lab workspace to Firestore under the verified Firebase UID.

The backend file store is not a safe shared source of truth for a horizontally scaled or restartable cloud service unless its data directory is backed by a genuinely persistent, shared volume with appropriate concurrency control. The code also has a temporary-directory fallback. A migration must therefore address more than the session list.

## Current backend file-store inventory

`server.ts` currently resolves:

- `DATA_DIR`: `PATHOXPERT_DATA_DIR` or `server-data` beside the server source.
- `DB_FILE`: `DATA_DIR/db.json`.
- `CANONICAL_PDFS_DIR`: `DATA_DIR/canonical-pdfs`.

The current `ensureDataDirectories()` now fails startup if the configured data or canonical-PDF directory is not writable; it no longer silently switches to an OS temporary directory. PR #15 validates recognized database fields, attempts recovery from `db.json.bak`, preserves unreadable primary/backup artifacts, and blocks fresh initialization when prior artifacts exist but cannot be loaded. PR #16 creates the primary DB, temporary DB file, and backup with POSIX mode `0600` where supported. These changes improve safety but do not make the file store persistent or shared across instances.

The current `ExtendedServerDatabase` includes:

| Field | Purpose |
|---|---|
| `users` | Lab account records, including email and Firebase UID binding metadata |
| `admin` | Super-admin account |
| `userSessions` | Hashed bearer-token session records and expiry |
| `auditLogs` | Security and administration audit history |
| `license` | Global license state |
| `userLicenses` | Per-user license state |
| `publicReportIndex` | Public report lookup index |
| `userLabData` | Server-side workspace buckets keyed by Express account identity |

Canonical report PDFs and backup/staging/rollback artifacts also use filesystem paths. Moving only `userSessions` would therefore leave other critical state dependent on the same storage model.

## Current Firestore workspace path

The browser uses the Firebase client SDK and the configured project `labnexus-pro-3d74f`. The workspace is organized under:

- `users/{firebaseUid}`
- `users/{firebaseUid}/patients`
- `users/{firebaseUid}/doctors`
- `users/{firebaseUid}/tests`
- `users/{firebaseUid}/reports`
- `users/{firebaseUid}/sessions`
- `users/{firebaseUid}/sessionArchives`
- `users/{firebaseUid}/settings/workspace`
- `users/{firebaseUid}/private/profile`
- `users/{firebaseUid}/brandingChunks`

The Firestore rules require an authenticated, verified owner and validate record ownership and allowed fields. The app also checks that the Firebase email matches the LabNexus account email and, when bound, the Firebase UID matches the account's stored UID.

This is a separate persistence path from the Express `userLabData` bucket. Both paths must be reconciled before either is declared the only source of truth.

## Why the production 401 issue is not fully solved by PR #10

PR #10 makes failed local database writes visible instead of silently allowing a success response. It does not make the file store durable or shared.

The backend stores hashed session records in `db.userSessions`. A session can fail to resolve if the instance handling a request does not have the same session state as the instance that created it, or if the file-backed state is lost/replaced. This is a credible failure mode, not proof that every previously observed 401 had this cause.

PR #11 prevents two auth-rejection paths from purging recoverable account-scoped browser workspace caches. It is a data-recovery safeguard, not a backend persistence migration.

PR #15 prevents malformed or unreadable database files from being silently replaced by a fresh empty database and removes the temporary-directory fallback. PR #16 restricts database and backup file permissions to `0600` on POSIX systems. Neither PR changes the underlying ephemeral/local-file durability limitation.

## Required migration gates

Do not change production storage paths or move records until all gates below are satisfied:

1. **Independent backups:** obtain and verify a full backend backup (including DB and canonical PDFs) and a separate Firestore export/backup. Record checksums and timestamps.
2. **Production inventory:** capture live counts for users, active/blocked accounts, sessions, licenses, audit entries, public report index entries, lab records, financial archives, and canonical PDFs. Do not use real patient details in test fixtures.
3. **Identity mapping:** verify every Express account's `firebaseUid` and verified email mapping. Identify unbound, duplicate, or mismatched accounts. Preserve the `usr-admin-master` account and super-admin separation.
4. **Source-of-truth decision:** specify which system owns each entity. Do not assume that Firestore workspace documents already contain the custom account, license, audit, super-admin, and public-report state.
5. **Platform capability check:** confirm the actual AI Studio deployment runtime, available persistent-storage options, Firestore database identity, and whether server-side privileged access is available. Do not add a service-account key to browser code or weaken Firestore rules to avoid this check.
6. **Migration rehearsal:** run an idempotent dry-run against a verified backup in an isolated environment. Compare per-account counts, IDs, ownership, and checksums before any production write.
7. **Cutover and rollback:** define a controlled write-freeze/cutover window, tested rollback, and a period in which the old store remains untouched until the new store is verified.

## Recommended implementation sequence

### Phase A — establish the baseline

- Add automated regression coverage for auth rejection preserving local workspace caches (implemented separately in CI).
- Add a read-only storage inventory that reports counts and file sizes without returning patient names or other PHI (implemented in `scripts/storage-inventory.mjs`).

#### Running the local backup inventory

Run this only against a copy of a database backup on a trusted local machine. It does not connect to production or upload data.

```bash
npm run inventory:storage -- --db /path/to/backup/db.json --pdf-dir /path/to/backup/canonical-pdfs
```

On Windows PowerShell, use quoted local paths, for example:

```powershell
npm run inventory:storage -- --db "D:\\LabNexusBackup\\db.json" --pdf-dir "D:\\LabNexusBackup\\canonical-pdfs"
```

The JSON output contains aggregate counts and byte sizes only. It also reports how many Express users have a bound Firebase UID, how many lack one, how many have a verified email, duplicate Firebase UID groups, and whether lab buckets carry explicit user/account owner metadata. These are counts only; no UID, account ID, email, or bucket key is printed. Duplicate UID groups and buckets without explicit owner metadata require manual investigation before any migration. It does not print names, emails, phone numbers, IDs, record values, file names, or paths. The utility is read-only and exits without changing files if the input database is missing or invalid. A missing PDF directory is reported as not present; confirm the correct backup PDF path before interpreting that count.
- Confirm the actual production deployment and backup capability before changing runtime storage.

### Phase B — introduce a storage boundary

- Define typed repository interfaces for accounts, sessions, licenses, audit logs, lab workspace buckets, public report index, and canonical PDF metadata.
- Keep current file-backed behavior behind the existing adapter while tests establish parity.
- Add concurrency and multi-instance tests. Atomic file rename alone does not prevent two instances from overwriting each other's snapshots.

### Phase C — choose and implement the durable provider

- Prefer the existing Firebase identity and per-user Firestore workspace model only after the server-side authorization and privileged-operation design is confirmed.
- If the Starter-tier environment cannot provide secure server-side privileged access, do not simulate it with client flags or public write rules. Evaluate a supported persistent backend/provider or a carefully scoped Firebase Auth migration.
- Preserve super-admin operations, licensing, audit trails, public report lookup, session revocation, and PDF delivery as first-class requirements.

### Phase D — migrate with verification

- Map Express account IDs to Firebase UIDs explicitly; never infer a mapping from a name or phone number.
- Import into a separate versioned namespace or staging collection first.
- Verify all counts and checksums per account.
- Enable the new provider only after a rehearsal and rollback test pass.
- Keep the original DB and PDFs read-only until post-cutover reconciliation is complete.

## Explicit non-actions

This audit does not:

- Read, export, or alter production patient records.
- Create or change Firebase security rules.
- Disable authentication or session validation.
- Move or delete `db.json`, backup files, PDFs, licenses, users, sessions, or audit entries.
- Add service-account credentials or secrets to the repository.
- Claim that the backend is now durable.

## Current safe status

The recent PRs improve write-failure reporting, IndexedDB transaction reliability, and local workspace recovery. They do not complete the durable backend migration. Production data access and verified backups are mandatory before that migration can safely proceed.
