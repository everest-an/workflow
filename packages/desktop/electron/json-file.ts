import fs from 'fs';
import path from 'path';

export function stripUtf8Bom(input: string): string {
  return input.charCodeAt(0) === 0xFEFF ? input.slice(1) : input;
}

export function parseJsonWithBom<T = any>(input: string): T {
  return JSON.parse(stripUtf8Bom(input)) as T;
}

function parseJsonFileRaw<T = any>(filePath: string): T {
  return parseJsonWithBom<T>(fs.readFileSync(filePath, 'utf8'));
}

export function readJsonFileWithBom<T = any>(filePath: string): T {
  // If in-memory state is ahead of disk (write happened, debounce not elapsed yet),
  // serve the in-memory snapshot so a caller never reads back a stale file right
  // after writing. Deep-cloned because callers take ownership of the result.
  const cached = writeCache.get(filePath);
  if (cached?.dirty && cached.data) {
    return JSON.parse(JSON.stringify(cached.data)) as T;
  }
  try {
    return parseJsonFileRaw<T>(filePath);
  } catch (err) {
    if (path.basename(filePath).toLowerCase() === 'openclaw.json' && repairKnownInvalidOpenClawJsonText(filePath)) {
      return parseJsonFileRaw<T>(filePath);
    }
    throw err;
  }
}

export function repairKnownInvalidOpenClawJsonText(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;

  try {
    parseJsonFileRaw(filePath);
    return false;
  } catch {
    // Continue with narrow text repair below.
  }

  const knownAgentNames: Record<string, string> = {
    'social-content-creator': 'social-content-creator',
    'xiaohongshu-specialist': 'xiaohongshu-specialist',
  };

  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  let changed = false;

  for (let i = 0; i < lines.length; i++) {
    const idMatch = lines[i].match(/^\s+"id":\s+"([^"]+)"/);
    if (!idMatch) continue;
    const replacementName = knownAgentNames[idMatch[1]];
    if (!replacementName) continue;

    for (let j = i + 1; j < Math.min(i + 16, lines.length); j++) {
      if (!/^\s+"name":/.test(lines[j])) continue;
      if (lines[j].includes(`"name": "${replacementName}"`)) continue;
      lines[j] = `          "name": "${replacementName}",`;
      changed = true;
    }
  }

  if (!changed) return false;

  fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}`);
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  try {
    parseJsonFileRaw(filePath);
    console.warn(`[config-guard] Repaired known invalid agent identity JSON in ${path.basename(filePath)}`);
    return true;
  } catch {
    return false;
  }
}

export function restoreInvalidJsonFromBackupIfNeeded(filePath: string): Record<string, any> | null {
  if (!fs.existsSync(filePath)) return null;

  repairKnownInvalidOpenClawJsonText(filePath);
  const bakPath = filePath + '.desktop-bak';
  if (fs.existsSync(bakPath)) {
    repairKnownInvalidOpenClawJsonText(bakPath);
  }

  try {
    readJsonFileWithBom(filePath);
    return null;
  } catch {
    // Continue to backup recovery below.
  }

  if (!fs.existsSync(bakPath)) return null;

  try {
    const backup = readJsonFileWithBom<Record<string, any>>(bakPath);
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) return null;

    const corruptPath = `${filePath}.corrupt-${Date.now()}`;
    try {
      fs.copyFileSync(filePath, corruptPath);
    } catch {
      // Best-effort forensic copy only.
    }
    fs.copyFileSync(bakPath, filePath);
    console.warn(`[config-guard] Restored invalid JSON from backup: ${path.basename(filePath)}`);
    return backup;
  } catch (err) {
    console.warn('[config-guard] Invalid JSON backup restore failed:', err);
    return null;
  }
}

/**
 * Minimum size ratio for write protection.  If the new JSON content is smaller
 * than this ratio compared to the existing file, the write is rejected unless
 * explicitly opted-out via `skipSizeCheck`.  This catches accidental config
 * truncation (e.g. OpenClaw stripping desktop-specific fields on gateway startup,
 * or ConvertTo-Json depth truncation on Windows).
 */
const DEFAULT_MIN_SIZE_RATIO = 0.4;

// ---------------------------------------------------------------------------
// In-memory write cache with debounced async flush.
//
// Why this exists: every mutation of openclaw.json used to run four *synchronous*
// fs calls (existsSync + statSync + copyFileSync backup + writeFileSync + renameSync)
// directly on the Electron main process. The main process owns the single event
// loop, so each of those writes froze window input for the duration of the disk
// I/O. Thirty-plus call sites did read-modify-write against the same ~48KB file,
// so concurrent writers also clobbered each other's fields — which is why the
// size-drop guard, backup merge and raw-text JSON repair below all had to exist.
//
// Now a write updates one in-memory record per path and returns immediately, so
// every reader observes a single source of truth and racing writers compose
// instead of overwrite. The file itself is flushed asynchronously after a short
// debounce. The public signature stays synchronous, so call sites are unchanged.
// ---------------------------------------------------------------------------

interface WriteCacheEntry {
  data: Record<string, any>;
  /** True while in-memory state is ahead of what is on disk. */
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Byte size of the last persisted payload — lets the size guard skip stat(). */
  lastSize: number;
}

const writeCache = new Map<string, WriteCacheEntry>();
const FLUSH_DEBOUNCE_MS = 250;

function getCacheEntry(filePath: string): WriteCacheEntry {
  let entry = writeCache.get(filePath);
  if (!entry) {
    entry = { data: {}, dirty: false, timer: null, lastSize: 0 };
    writeCache.set(filePath, entry);
  }
  return entry;
}

async function flushEntry(filePath: string): Promise<void> {
  const entry = writeCache.get(filePath);
  if (!entry || !entry.dirty) return;

  // Snapshot before awaiting so a write arriving mid-flush marks itself dirty
  // again instead of being lost.
  const payload = JSON.stringify(entry.data, null, 2);
  entry.dirty = false;
  entry.lastSize = Buffer.byteLength(payload, 'utf8');

  const tmpPath = filePath + '.tmp';
  try {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(tmpPath, payload, 'utf8');
    await fs.promises.rename(tmpPath, filePath);
    return;
  } catch {
    // Fall through to direct write: rename can fail on Windows when antivirus
    // holds a handle on the target file.
  }

  try {
    await fs.promises.writeFile(filePath, payload, 'utf8');
  } catch (err) {
    // Keep it dirty so the next write retries rather than silently dropping config.
    entry.dirty = true;
    console.warn(`[config-guard] Deferred write to ${path.basename(filePath)} failed:`, err);
    return;
  }
  try { await fs.promises.unlink(tmpPath); } catch { /* ignore */ }
}

function scheduleFlush(filePath: string): void {
  const entry = getCacheEntry(filePath);
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.timer = null;
    void flushEntry(filePath);
  }, FLUSH_DEBOUNCE_MS);
  // A pending config flush should never be the reason the process stays alive.
  entry.timer.unref?.();
}

/**
 * Synchronously flush every pending write. Call this from the app's quit/before-quit
 * handler only — it is the one place where blocking is correct, because the process
 * is about to disappear and unsaved config would be lost.
 */
export function flushPendingJsonWritesSync(): void {
  for (const [filePath, entry] of writeCache.entries()) {
    if (!entry.dirty) continue;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }

    const payload = JSON.stringify(entry.data, null, 2);
    const tmpPath = filePath + '.tmp';
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, filePath);
      entry.dirty = false;
      continue;
    } catch {
      // fall through
    }
    try {
      fs.writeFileSync(filePath, payload, 'utf8');
      entry.dirty = false;
    } catch (err) {
      console.warn(`[config-guard] Final flush to ${path.basename(filePath)} failed:`, err);
    }
  }
}

/**
 * Safely write JSON to a file with backup and size-drop protection.
 *
 * 1. Updates the in-memory record for this path immediately (single source of truth).
 * 2. Rejects writes that shrink the payload below `minSizeRatio` (default 40%),
 *    logging a warning instead of silently truncating.
 * 3. Schedules a debounced async flush: write to `.tmp`, then rename (atomic).
 *
 * The function returns synchronously and does no disk I/O on the hot path, so it
 * is safe to call from IPC handlers without stalling the main-process event loop.
 */
export function safeWriteJsonFile(
  filePath: string,
  data: Record<string, any>,
  options?: {
    /** Minimum new/old size ratio.  Below this the write is rejected.  Default 0.4. */
    minSizeRatio?: number;
    /** Bypass the size-drop check (use when the caller intentionally removes fields). */
    skipSizeCheck?: boolean;
  },
): { written: boolean; reason?: string } {
  const entry = getCacheEntry(filePath);

  const newContent = JSON.stringify(data, null, 2);
  const newSize = Buffer.byteLength(newContent, 'utf8');

  // Size-drop protection. Baseline comes from the cache; the on-disk size is only
  // stat'ed once per path (first write after process start).
  if (!options?.skipSizeCheck) {
    if (!entry.lastSize) {
      try { entry.lastSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0; } catch { entry.lastSize = 0; }
    }
    const oldSize = entry.lastSize;
    const ratio = options?.minSizeRatio ?? DEFAULT_MIN_SIZE_RATIO;
    if (oldSize > 0 && newSize / oldSize < ratio) {
      // Only reject for non-trivial configs. Small files (< 500 bytes) can legitimately
      // shrink by large ratios (e.g. deduplicating bindings from 3→1).
      // The guard is designed to catch Gateway stripping desktop fields from
      // a full config (~10KB → ~3KB), not small-file fluctuations.
      if (oldSize >= 500) {
        console.warn(
          `[config-guard] Rejected write to ${path.basename(filePath)}: ` +
          `size would drop from ${oldSize} to ${newSize} bytes ` +
          `(ratio ${(newSize / oldSize).toFixed(2)} < threshold ${ratio}). ` +
          `This usually means OpenClaw or an external process stripped desktop-specific fields.`,
        );
        return { written: false, reason: 'size-drop-rejected' };
      }
    }
  }

  // Backup once per debounce window instead of on every write.
  if (!entry.dirty) {
    try {
      if (fs.existsSync(filePath)) {
        fs.copyFileSync(filePath, filePath + '.desktop-bak');
      }
    } catch {
      // Best-effort backup; don't block the write.
    }
  }

  entry.data = data;
  entry.dirty = true;
  scheduleFlush(filePath);

  return { written: true };
}

/**
 * Recover desktop-specific fields that OpenClaw's Gateway may have stripped
 * from openclaw.json.  Instead of blindly restoring the entire backup (which
 * would revert legitimate schema changes after an OpenClaw upgrade), we
 * **merge** missing top-level keys from the backup into the current config.
 *
 * Returns the merged config object, or null if no merge was needed/possible.
 */
export function restoreConfigFromBackupIfNeeded(
  configPath: string,
  minSizeRatio = DEFAULT_MIN_SIZE_RATIO,
): Record<string, any> | null {
  const bakPath = configPath + '.desktop-bak';
  if (!fs.existsSync(bakPath) || !fs.existsSync(configPath)) return null;

  try {
    const currentSize = fs.statSync(configPath).size;
    const bakSize = fs.statSync(bakPath).size;

    // Only act if backup is significantly larger than current file.
    if (bakSize > 0 && currentSize > 0 && currentSize / bakSize < minSizeRatio) {
      const currentContent = readJsonFileWithBom<Record<string, any>>(configPath);
      const bakContent = readJsonFileWithBom<Record<string, any>>(bakPath);
      if (!bakContent || typeof bakContent !== 'object' || Array.isArray(bakContent)) return null;
      if (!currentContent || typeof currentContent !== 'object' || Array.isArray(currentContent)) return null;

      // Merge strategy: for each top-level key in the backup that is missing
      // or empty in the current config, copy it over.  Keys that already exist
      // in the current config are LEFT UNTOUCHED — this preserves any schema
      // changes that a newer OpenClaw version introduced.
      let merged = false;
      for (const key of Object.keys(bakContent)) {
        if (!(key in currentContent) || currentContent[key] === undefined) {
          currentContent[key] = bakContent[key];
          merged = true;
        } else if (
          // Deep-merge one level for objects: restore missing sub-keys.
          // This handles e.g. plugins.installs being stripped but plugins.entries kept.
          typeof bakContent[key] === 'object' && bakContent[key] !== null && !Array.isArray(bakContent[key]) &&
          typeof currentContent[key] === 'object' && currentContent[key] !== null && !Array.isArray(currentContent[key])
        ) {
          for (const subKey of Object.keys(bakContent[key])) {
            if (!(subKey in currentContent[key]) || currentContent[key][subKey] === undefined) {
              currentContent[key][subKey] = bakContent[key][subKey];
              merged = true;
            }
          }
        }
      }

      if (merged) {
        console.log(
          `[config-guard] Merged missing fields from backup: current=${currentSize}B, backup=${bakSize}B`,
        );
        fs.writeFileSync(configPath, JSON.stringify(currentContent, null, 2), 'utf8');
        return currentContent;
      }
    }
  } catch (err) {
    console.warn('[config-guard] Backup merge failed:', err);
  }

  return null;
}
