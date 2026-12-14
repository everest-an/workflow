#!/usr/bin/env node
/**
 * Prepare the self-contained runtime that ships inside the installer:
 *   resources/runtime/<platform>-<arch>/
 *     node/                portable Node.js (node.exe or bin/node)
 *     openclaw/            npm prefix containing openclaw + deps
 *     extensions/openclaw-memory/  bundled Awareness Memory plugin
 *
 * Run this on the target OS before electron-builder. It needs network access
 * at build time, never at app first-run.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(__dirname, '..');
const NODE_VERSION = '24.24.0';
const OPENCLAW_VERSION = '2026.12.10';
const MEMORY_PLUGIN_VERSION = '0.6.16';

function arg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  const eq = process.argv.find((v) => v.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
}

const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch);
const key = `${platform}-${arch}`;
const runtimeRoot = path.join(packageDir, 'resources', 'runtime', key);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-runtime-'));

const isWin = platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';
const nodeArchive = (() => {
  if (isWin) return `node-v${NODE_VERSION}-win-${arch}.zip`;
  if (platform === 'darwin') return `node-v${NODE_VERSION}-darwin-${arch}.tar.gz`;
  if (platform === 'linux') return `node-v${NODE_VERSION}-linux-${arch}.tar.gz`;
  throw new Error(`unsupported platform ${platform}`);
})();
const nodeUrl = `https://nodejs.org/dist/v${NODE_VERSION}/${nodeArchive}`;
const archivePath = path.join(tmp, nodeArchive);

function run(cmd, args, opts = {}) {
  console.log(`[runtime] ${cmd} ${args.join(' ')}`);
  if (process.platform === 'win32' && cmd.toLowerCase().endsWith('.cmd')) {
    execFileSync(cmd, args, { stdio: 'inherit', shell: true, ...opts });
    return;
  }
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

function rm(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch {}
}

async function download(url, dest) {
  run('curl', ['-L', '--fail', '--retry', '3', '--retry-delay', '2', '-o', dest, url]);
  const stat = fs.statSync(dest);
  if (stat.size < 1024 * 1024) throw new Error(`download too small: ${url} (${stat.size} bytes)`);
}

function extract(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  if (archive.endsWith('.zip')) {
    run('tar', ['-xf', archive, '-C', dest]);
  } else {
    run('tar', ['-xzf', archive, '-C', dest]);
  }
}

async function main() {
  console.log(`[runtime] target ${key}, Node ${NODE_VERSION}, OpenClaw ${OPENCLAW_VERSION}`);
  rm(runtimeRoot);
  fs.mkdirSync(path.join(runtimeRoot, 'node'), { recursive: true });

  // 1. Node.js
  await download(nodeUrl, archivePath);
  const nodeExtract = path.join(tmp, 'node');
  extract(archivePath, nodeExtract);
  const nodeDirName = fs.readdirSync(nodeExtract).find((name) => name.startsWith(`node-v${NODE_VERSION}`));
  if (!nodeDirName) throw new Error('Node archive root not found');
  const nodeSrc = path.join(nodeExtract, nodeDirName);
  if (isWin) {
    fs.copyFileSync(path.join(nodeSrc, 'node.exe'), path.join(runtimeRoot, 'node', 'node.exe'));
  } else {
    fs.mkdirSync(path.join(runtimeRoot, 'node', 'bin'), { recursive: true });
    fs.copyFileSync(path.join(nodeSrc, 'bin', 'node'), path.join(runtimeRoot, 'node', 'bin', 'node'));
    fs.chmodSync(path.join(runtimeRoot, 'node', 'bin', 'node'), 0o755);
  }
  for (const license of ['LICENSE', 'LICENSE.txt']) {
    const src = path.join(nodeSrc, license);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(runtimeRoot, 'node', license));
  }

  // 2. OpenClaw + production dependencies
  const openclawPrefix = path.join(runtimeRoot, 'openclaw');
  fs.mkdirSync(openclawPrefix, { recursive: true });
  run(npm, [
    'install',
    '--prefix', openclawPrefix,
    '--omit=dev',
    '--no-audit',
    '--no-fund',
    '--no-progress',
    `openclaw@${OPENCLAW_VERSION}`,
  ], { cwd: openclawPrefix });

  const openclawPkg = path.join(openclawPrefix, 'node_modules', 'openclaw');
  if (!fs.existsSync(path.join(openclawPkg, 'openclaw.mjs'))) {
    throw new Error('openclaw.mjs missing after npm install');
  }
  const openclawLicense = path.join(openclawPkg, 'LICENSE');
  if (fs.existsSync(openclawLicense)) {
    fs.copyFileSync(openclawLicense, path.join(openclawPrefix, 'LICENSE.openclaw'));
  }

  // 3. Awareness Memory plugin: pack, extract to a package root, install its deps
  const pluginPrefix = path.join(runtimeRoot, 'extensions', 'openclaw-memory');
  fs.mkdirSync(pluginPrefix, { recursive: true });
  const packDir = path.join(tmp, 'plugin-pack');
  fs.mkdirSync(packDir, { recursive: true });
  run(npm, [
    'pack',
    `@awareness-sdk/openclaw-memory@${MEMORY_PLUGIN_VERSION}`,
    '--pack-destination', packDir,
    '--no-audit',
    '--no-fund',
    '--no-progress',
  ], { cwd: packDir });
  const tgz = fs.readdirSync(packDir).find((name) => name.endsWith('.tgz'));
  if (!tgz) throw new Error('memory plugin tarball not found');
  run('tar', ['-xzf', path.join(packDir, tgz), '-C', pluginPrefix, '--strip-components=1']);
  if (!fs.existsSync(path.join(pluginPrefix, 'package.json'))) {
    throw new Error('memory plugin package.json missing after extract');
  }
  // The plugin only imports Node built-ins (fs/path); its MCP SDK peer is
  // provided by OpenClaw's own dependency tree. Installing it standalone
  // triggers an npm arborist crash on macOS, so keep the packed package as-is.

  // 4. Manifest
  fs.writeFileSync(path.join(runtimeRoot, 'manifest.json'), JSON.stringify({
    platform,
    arch,
    node: NODE_VERSION,
    openclaw: OPENCLAW_VERSION,
    memoryPlugin: MEMORY_PLUGIN_VERSION,
    builtAt: new Date().toISOString(),
  }, null, 2));

  const size = fs.readdirSync(runtimeRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
        const full = path.join(dir, entry.name);
        return sum + (entry.isDirectory() ? walk(full) : fs.statSync(full).size);
      }, 0);
      return `${d.name}=${(walk(path.join(runtimeRoot, d.name)) / 1024 / 1024).toFixed(1)}MB`;
    });
  console.log(`[runtime] ready: ${runtimeRoot} (${size.join(', ')})`);
}

main()
  .catch((err) => {
    console.error('[runtime] FAILED', err);
    process.exitCode = 1;
  })
  .finally(() => rm(tmp));
