import assert from 'node:assert/strict';
import fs from 'node:fs';

const serverSource = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const saveStart = serverSource.indexOf('function saveDatabase(');
const saveEnd = serverSource.indexOf('\nexport interface StartServerOptions', saveStart);
assert.notEqual(saveStart, -1, 'saveDatabase function must exist');
assert.notEqual(saveEnd, -1, 'saveDatabase function boundary must exist');

const saveBody = serverSource.slice(saveStart, saveEnd);
assert.match(saveBody, /writePrivateFile\(tmpFile,\s*jsonStr,\s*['"]utf-8['"]\)/);
assert.match(saveBody, /enforcePrivateFilePermissions\(DB_FILE\)/);
assert.match(saveBody, /copyPrivateFile\(DB_FILE,\s*bakFile\)/);
assert.match(saveBody, /writePrivateFile\(DB_FILE,/);
assert.doesNotMatch(saveBody, /0o(?:666|777)/);
assert.match(serverSource, /from ['"].*storagePermissions\.ts['"]/);

console.log('DATABASE_FILE_PERMISSION_REGRESSION_PASSED');
