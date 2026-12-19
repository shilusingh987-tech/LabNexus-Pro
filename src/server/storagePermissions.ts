import fs from 'fs';
import path from 'path';

export const PRIVATE_DIR_MODE = 0o700;
export const PRIVATE_FILE_MODE = 0o600;

export function isPosixPlatform(platform: NodeJS.Platform = process.platform): boolean {
  return platform !== 'win32';
}

function formatFsError(action: string, targetPath: string, err: unknown): Error {
  const detail = err instanceof Error ? err.message : String(err);
  const wrapped = new Error(`Failed to ${action} on "${targetPath}": ${detail}`);
  if (err && typeof err === 'object' && 'code' in err) {
    (wrapped as NodeJS.ErrnoException).code = (err as NodeJS.ErrnoException).code;
  }
  (wrapped as Error & { cause?: unknown }).cause = err;
  return wrapped;
}

/**
 * Enforces owner-only (0o700) permissions on an existing directory on POSIX platforms.
 * Skips POSIX chmod on Windows. Never swallows permission failures.
 */
export function enforcePrivateDirPermissions(
  dirPath: string,
  platform: NodeJS.Platform = process.platform
): void {
  if (!dirPath) {
    throw new Error('Directory path is required to enforce private directory permissions.');
  }
  if (!isPosixPlatform(platform)) {
    return;
  }
  try {
    fs.chmodSync(dirPath, PRIVATE_DIR_MODE);
  } catch (err) {
    throw formatFsError('set private directory permissions (0700)', dirPath, err);
  }
}

/**
 * Enforces owner-only (0o600) permissions on an existing file on POSIX platforms.
 * Skips POSIX chmod on Windows. Never swallows permission failures.
 */
export function enforcePrivateFilePermissions(
  filePath: string,
  platform: NodeJS.Platform = process.platform
): void {
  if (!filePath) {
    throw new Error('File path is required to enforce private file permissions.');
  }
  if (!isPosixPlatform(platform)) {
    return;
  }
  try {
    fs.chmodSync(filePath, PRIVATE_FILE_MODE);
  } catch (err) {
    throw formatFsError('set private file permissions (0600)', filePath, err);
  }
}

/**
 * Creates missing directory segments (if needed) and enforces 0o700 on every newly created
 * segment as well as the target directory itself on POSIX platforms.
 * Existing target directories are also tightened to 0o700.
 */
export function ensurePrivateDirectory(
  dirPath: string,
  platform: NodeJS.Platform = process.platform
): void {
  if (!dirPath) {
    throw new Error('Directory path is required.');
  }
  const resolved = path.resolve(dirPath);
  const posix = isPosixPlatform(platform);

  // Collect any non-existent segments down from the nearest existing ancestor
  // so intermediate directories created inside our tree also receive 0o700 regardless of umask.
  const missingSegments: string[] = [];
  let cursor = resolved;
  while (cursor && !fs.existsSync(cursor)) {
    missingSegments.unshift(cursor);
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  for (const seg of missingSegments) {
    try {
      if (!fs.existsSync(seg)) {
        fs.mkdirSync(seg, posix ? { mode: PRIVATE_DIR_MODE } : undefined);
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        throw formatFsError('create private directory', seg, err);
      }
    }
    enforcePrivateDirPermissions(seg, platform);
  }

  // Ensure even a pre-existing target directory is tightened to 0o700 on POSIX
  enforcePrivateDirPermissions(resolved, platform);
}

/**
 * Writes a file with owner-only permissions (0o600 on POSIX) and explicitly applies
 * chmod 0o600 afterward so pre-existing files or permissive umasks cannot leave loose modes.
 */
export function writePrivateFile(
  filePath: string,
  data: string | NodeJS.ArrayBufferView,
  encoding?: BufferEncoding,
  platform: NodeJS.Platform = process.platform
): void {
  const posix = isPosixPlatform(platform);
  try {
    const options: fs.WriteFileOptions = {};
    if (encoding) options.encoding = encoding;
    if (posix) options.mode = PRIVATE_FILE_MODE;
    fs.writeFileSync(filePath, data, options);
  } catch (err) {
    throw formatFsError('write private file', filePath, err);
  }
  enforcePrivateFilePermissions(filePath, platform);
}

/**
 * Copies a file and enforces owner-only permissions (0o600 on POSIX) on the destination.
 */
export function copyPrivateFile(
  srcPath: string,
  destPath: string,
  platform: NodeJS.Platform = process.platform
): void {
  try {
    fs.copyFileSync(srcPath, destPath);
  } catch (err) {
    throw formatFsError('copy private file', destPath, err);
  }
  enforcePrivateFilePermissions(destPath, platform);
}

/**
 * Recursively applies 0o700 to directories and 0o600 to regular files inside a managed
 * private storage root on POSIX systems (skips symlinks for safety).
 */
export function hardenExistingPrivateTree(
  rootDir: string,
  options: { includeRoot?: boolean; platform?: NodeJS.Platform } = {}
): void {
  const platform = options.platform ?? process.platform;
  if (!isPosixPlatform(platform)) {
    return;
  }
  if (!rootDir || !fs.existsSync(rootDir)) {
    return;
  }
  const rootStat = fs.lstatSync(rootDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return;
  }
  if (options.includeRoot !== false) {
    enforcePrivateDirPermissions(rootDir, platform);
  }

  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(rootDir, entry.name);
    const stat = fs.lstatSync(entryPath);
    if (stat.isSymbolicLink()) {
      continue;
    }
    if (stat.isDirectory()) {
      hardenExistingPrivateTree(entryPath, { includeRoot: true, platform });
    } else if (stat.isFile()) {
      enforcePrivateFilePermissions(entryPath, platform);
    }
  }
}
