const fs = require('node:fs');
const path = require('node:path');

/**
 * electron-builder's extraResources matcher skipped parts of the large
 * self-contained runtime on Windows. Copy it explicitly after the app directory
 * exists, before signing and installer creation.
 */
module.exports = async function afterPack(context) {
  const source = path.join(__dirname, '..', 'resources', 'runtime');
  if (!fs.existsSync(source)) {
    console.warn('[afterPack] no resources/runtime directory; skipping bundled runtime');
    return;
  }
  const resources = context.electronPlatformName === 'darwin'
    ? path.join(context.appOutDir, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const target = path.join(resources, 'runtime');
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(source, target, { recursive: true, force: true });
  console.log(`[afterPack] bundled runtime copied to ${target}`);
};
