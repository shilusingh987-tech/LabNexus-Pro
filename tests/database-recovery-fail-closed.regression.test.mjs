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

console.log('DATABASE_RECOVERY_FAIL_CLOSED_REGRESSION_PASSED');
