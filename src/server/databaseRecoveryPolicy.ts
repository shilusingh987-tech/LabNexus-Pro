/**
 * Accept legacy databases with omitted optional fields, but reject malformed values
 * for any known field so sanitization cannot silently replace stored data with empties.
 */
export function isRecognizedDatabaseShape(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const db = value as Record<string, unknown>;
  const objectValue = (entry: unknown) =>
    Boolean(entry && typeof entry === 'object' && !Array.isArray(entry));

  if ('users' in db && !Array.isArray(db.users)) return false;
  if ('userSessions' in db && !Array.isArray(db.userSessions)) return false;
  if ('auditLogs' in db && !Array.isArray(db.auditLogs)) return false;
  if ('admin' in db && db.admin !== null && !objectValue(db.admin)) return false;
  if ('license' in db && db.license !== null && !objectValue(db.license)) return false;
  if ('userLicenses' in db && db.userLicenses !== null && !objectValue(db.userLicenses)) return false;
  if ('publicReportIndex' in db && db.publicReportIndex !== null && !objectValue(db.publicReportIndex)) return false;
  if ('userLabData' in db && db.userLabData !== null && !objectValue(db.userLabData)) return false;

  return (
    Array.isArray(db.users) ||
    Array.isArray(db.userSessions) ||
    Array.isArray(db.auditLogs) ||
    objectValue(db.userLabData) ||
    objectValue(db.admin) ||
    objectValue(db.license) ||
    objectValue(db.userLicenses) ||
    objectValue(db.publicReportIndex)
  );
}

/**
 * Prevent startup from replacing an existing database/backup when neither can be loaded.
 * A truly new installation has neither artifact and may create an initial database.
 */
export function assertSafeToInitializeFreshDatabase(primaryExists: boolean, backupExists: boolean): void {
  if (primaryExists || backupExists) {
    throw new Error(
      'Database recovery stopped: an existing database artifact could not be loaded. ' +
      'Existing files were preserved; restore from a verified backup before restarting.'
    );
  }
}
