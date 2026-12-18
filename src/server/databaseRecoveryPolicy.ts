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
