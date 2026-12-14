import fs from 'fs';
import path from 'path';

const runtimeKey = () => `${process.platform}-${process.arch}`;

function candidates(): string[] {
  const key = runtimeKey();
  const out: string[] = [];
  // Only a packaged app has process.resourcesPath pointing at its own resources.
  // Tests/dev must not accidentally pick up a runtime directory checked into the
  // repo; set WORKFLOW_DEV_RUNTIME=1 when you intentionally test the fallback.
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'runtime', key));
  if (process.env.WORKFLOW_DEV_RUNTIME === '1') {
    out.push(path.join(__dirname, '..', 'resources', 'runtime', key));
    out.push(path.join(process.cwd(), 'resources', 'runtime', key));
  }
  return out;
}

export function getBundledRuntimeRoot(): string | null {
  for (const candidate of candidates()) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function getBundledNodePath(): string | null {
  const root = getBundledRuntimeRoot();
  if (!root) return null;
  const candidate = process.platform === 'win32'
    ? path.join(root, 'node', 'node.exe')
    : path.join(root, 'node', 'bin', 'node');
  return fs.existsSync(candidate) ? candidate : null;
}

export function getBundledNodeDir(): string | null {
  const root = getBundledRuntimeRoot();
  if (!root) return null;
  const dir = process.platform === 'win32' ? path.join(root, 'node') : path.join(root, 'node', 'bin');
  return fs.existsSync(dir) ? dir : null;
}

/** OpenClaw installed with `npm install --prefix <root>/openclaw openclaw`. */
export function getBundledOpenClawDir(): string | null {
  const root = getBundledRuntimeRoot();
  if (!root) return null;
  const candidates = [
    path.join(root, 'openclaw', 'node_modules', 'openclaw'),
    path.join(root, 'openclaw'),
  ];
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, 'package.json'))) ?? null;
}

export function getBundledPluginDir(): string | null {
  const root = getBundledRuntimeRoot();
  if (!root) return null;
  const candidate = path.join(root, 'extensions', 'openclaw-memory');
  return fs.existsSync(path.join(candidate, 'package.json')) ? candidate : null;
}
