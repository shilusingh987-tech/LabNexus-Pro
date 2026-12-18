import assert from 'node:assert/strict';
import fs from 'node:fs';

const serverSource = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const saveStart = serverSource.indexOf('function saveDatabase(');
const saveEnd = serverSource.indexOf('\nexport interface StartServerOptions', saveStart);
assert.notEqual(saveStart, -1, 'saveDatabase function must exist');
assert.notEqual(saveEnd, -1, 'saveDatabase function boundary must exist');

const saveBody = serverSource.slice(saveStart, saveEnd);
assert.match(saveBody, /mode:\s*0o600/g);
assert.match(saveBody, /chmodSync\(DB_FILE,\s*0o600\)/);
assert.match(saveBody, /chmodSync\(bakFile,\s*0o600\)/);
assert.doesNotMatch(saveBody, /0o666/);
assert.doesNotMatch(saveBody, /chmodSync\([^\n]*0o777/);

console.log('DATABASE_FILE_PERMISSION_REGRESSION_PASSED');
