const fs = require('node:fs');
const path = require('node:path');

/**
 * electron-builder's extraResources matcher skipped parts of the large
 * self-contained runtime on Windows. Copy it explicitly after the app directory
 * exists, before signing and installer creation.
 */
module.exports = async function afterPack(context) {
  const resources = context.electronPlatformName === 'darwin'
    ? path.join(context.appOutDir, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const target = path.join(resources, 'runtime');
  const preload = path.join(__dirname, '..', 'resources', 'hide-console.cjs');
  const lockRecovery = path.join(__dirname, '..', 'resources', 'recover-gateway-lock.mjs');
  const recorderSource = path.join(__dirname, '..', 'resources', 'workflow-recorder');
  const liveSource = path.join(__dirname, '..', 'resources', 'live');
  const copyRecorder = () => {
    if (!fs.existsSync(recorderSource)) return;
    const recorderTarget = path.join(target, 'workflow-recorder');
    fs.rmSync(recorderTarget, { recursive: true, force: true });
    fs.cpSync(recorderSource, recorderTarget, { recursive: true, force: true });
  };
  const copyLive = () => {
    if (!fs.existsSync(liveSource)) return;
    const liveTarget = path.join(target, 'live');
    fs.rmSync(liveTarget, { recursive: true, force: true });
    fs.cpSync(liveSource, liveTarget, { recursive: true, force: true });
  };

  if (process.env.WORKFLOW_SKIP_BUNDLED_RUNTIME === '1') {
    console.log('[afterPack] WORKFLOW_SKIP_BUNDLED_RUNTIME=1; reusing existing runtime');
    fs.mkdirSync(target, { recursive: true });
    if (fs.existsSync(preload)) fs.copyFileSync(preload, path.join(target, 'hide-console.cjs'));
    if (fs.existsSync(lockRecovery)) fs.copyFileSync(lockRecovery, path.join(target, 'recover-gateway-lock.mjs'));
    copyRecorder();
    copyLive();
    return;
  }
  const source = path.join(__dirname, '..', 'resources', 'runtime');
  if (!fs.existsSync(source)) {
    console.warn('[afterPack] no resources/runtime directory; skipping bundled runtime');
    return;
  }
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(source, target, { recursive: true, force: true });
  if (fs.existsSync(preload)) fs.copyFileSync(preload, path.join(target, 'hide-console.cjs'));
  if (fs.existsSync(lockRecovery)) fs.copyFileSync(lockRecovery, path.join(target, 'recover-gateway-lock.mjs'));
  copyRecorder();
  copyLive();
  console.log(`[afterPack] bundled runtime copied to ${target}`);
};
