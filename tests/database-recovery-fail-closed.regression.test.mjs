import assert from 'node:assert/strict';
import { assertSafeToInitializeFreshDatabase } from '../src/server/databaseRecoveryPolicy.ts';

assert.doesNotThrow(() => assertSafeToInitializeFreshDatabase(false, false));
assert.throws(
  () => assertSafeToInitializeFreshDatabase(true, false),
  /existing database artifact could not be loaded/
);
assert.throws(
  () => assertSafeToInitializeFreshDatabase(false, true),
  /existing database artifact could not be loaded/
);
assert.throws(
  () => assertSafeToInitializeFreshDatabase(true, true),
  /existing database artifact could not be loaded/
);

const serverSource = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
assert.match(serverSource, /assertSafeToInitializeFreshDatabase/);
assert.match(serverSource, /refusing to use temporary storage/);
assert.doesNotMatch(serverSource, /os\.tmpdir\(\)/);
assert.doesNotMatch(serverSource, /chmodSync\(dir, 0o777\)/);
assert.match(serverSource, /hasRecognizedDatabaseShape/);
assert.match(serverSource, /preserveDatabaseRecoveryArtifacts\(\);[\s\S]*?assertSafeToInitializeFreshDatabase\(/);
assert.match(serverSource, /preserveDatabaseRecoveryArtifacts\(\)[\s\S]*?for \(const sourceFile of \[DB_FILE, bakFile\]\)/);

console.log('DATABASE_RECOVERY_FAIL_CLOSED_REGRESSION_PASSED');
