import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Recover a stale OpenClaw Gateway lock/state lease before starting a new
 * Gateway. OpenClaw normally waits for the lease TTL (2-3 minutes) when the
 * previous Gateway was force-killed; this removes the dead lease immediately.
 *
 * Usage: node recover-gateway-lock.mjs <openclaw-dist-dir>
 * Prints: no-lock | no-recovery-module | {recovered,removed} | recovery-skipped: ...
 */

function done(message) {
  if (message) console.log(message);
  process.exit(0);
}

const dist = process.argv[2];
if (!dist || !fs.existsSync(dist)) {
  console.error('openclaw dist directory not found');
  process.exit(2);
}

const file = fs.readdirSync(dist).find((name) => /^gateway-lock-recovery-.*\.mjs$/.test(name));
if (!file) done('no-recovery-module');

try {
  const mod = await import(pathToFileURL(path.join(dist, file)).href);
  if (typeof mod.inspectGatewayLockRecovery !== 'function' || typeof mod.recoverGatewayLock !== 'function') {
    done('no-recovery-exports');
  }

  const info = await mod.inspectGatewayLockRecovery();
  if (!info?.present) done('no-lock');

  try {
    const result = await mod.recoverGatewayLock({ confirmation: info.confirmation });
    done(JSON.stringify({ recovered: result?.recovered, removed: result?.removed }));
  } catch (err) {
    done('recovery-skipped: ' + (err?.message || String(err)));
  }
} catch (err) {
  done('recovery-error: ' + (err?.message || String(err)));
}
