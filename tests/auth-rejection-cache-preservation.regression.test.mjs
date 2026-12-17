import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const sourcePath = path.join(process.cwd(), 'src/context/LabContext.tsx');
const source = fs.readFileSync(sourcePath, 'utf8');

function extractBlock(marker) {
  const markerIndex = source.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Missing auth-rejection handler: ${marker}`);

  const openIndex = source.indexOf('{', markerIndex);
  assert.notEqual(openIndex, -1, `Missing handler block: ${marker}`);

  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, i + 1);
    }
  }

  assert.fail(`Unclosed auth-rejection handler: ${marker}`);
}

const handlers = [
  'if (errJson?.blocked || res.status === 401) {',
  'if (res.status === 401 || res.status === 403) {',
];

for (const marker of handlers) {
  const block = extractBlock(marker);
  assert.equal(
    block.includes('purgeInactiveUserWorkspaceCaches(null)'),
    false,
    `Auth rejection must not purge recoverable workspace caches: ${marker}`
  );
  assert.ok(
    block.includes('Keep this user\'s scoped workspace cache'),
    `Auth rejection handler must document the cache-preservation behavior: ${marker}`
  );
}

console.log('AUTH_REJECTION_CACHE_PRESERVATION_REGRESSION_PASSED');
