import fs from 'fs';
import path from 'path';

/**
 * OpenClaw / npm spawn many short-lived console children. `windowsHide: true`
 * on WorkFlow's own spawns only covers the first process; grandchildren
 * (npm -> cmd -> node) still flash console windows. We inject a tiny preload
 * into every bundled Node process through NODE_OPTIONS so their own
 * child_process calls also force windowsHide.
 */

let cachedPreloadPath: string | null | undefined;

export function getHideConsolePreloadPath(): string | null {
  if (cachedPreloadPath !== undefined) return cachedPreloadPath;

  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'runtime', 'hide-console.cjs') : '',
    // Dev / unpackaged: packages/desktop/resources/hide-console.cjs
    path.join(__dirname, '..', 'resources', 'hide-console.cjs'),
  ].filter(Boolean);

  cachedPreloadPath = candidates.find((candidate) => {
    try { return fs.existsSync(candidate); } catch { return false; }
  }) || null;
  return cachedPreloadPath;
}

export function getHiddenConsoleNodeOptions(base = process.env.NODE_OPTIONS): string {
  const preload = getHideConsolePreloadPath();
  const extra = preload ? `--require ${JSON.stringify(preload)}` : '';
  return [base, extra].filter(Boolean).join(' ');
}

export function withHiddenConsoleEnv<T extends Record<string, any>>(
  env?: T,
  baseNodeOptions?: string,
): T & { NODE_OPTIONS?: string } {
  const source = env || ({} as T);
  const nodeOptions = getHiddenConsoleNodeOptions(baseNodeOptions ?? source.NODE_OPTIONS ?? process.env.NODE_OPTIONS);
  if (!nodeOptions) return source as T;
  return { ...(source as object), NODE_OPTIONS: nodeOptions } as T & { NODE_OPTIONS?: string };
}

let installed = false;

/**
 * Patch the current Electron process's child_process module. Modules that
 * destructure `spawn` at import time keep the original function, so they must
 * still pass windowsHide explicitly; this covers everything else and forces
 * `detached` off on Windows (detached spawns get their own console window).
 */
export function installHiddenConsolePatch(): void {
  if (process.platform !== 'win32' || installed) return;

  // Use the real CommonJS module. TypeScript's __importStar wrapper creates
  // read-only getters, which made `cp.spawn = ...` throw in Electron.
  const anyCp: any = require('child_process');
  const fix = (options: any) => {
    const base = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
    return {
      ...base,
      windowsHide: true,
      ...(base.detached ? { detached: false } : {}),
    };
  };

  const assign = (name: string, value: any) => {
    try {
      Object.defineProperty(anyCp, name, {
        value,
        configurable: true,
        writable: true,
        enumerable: true,
      });
    } catch {
      try { anyCp[name] = value; } catch { /* leave the original in place */ }
    }
  };

  const patchSpawn = (name: string, fork: boolean) => {
    const original = anyCp[name];
    if (typeof original !== 'function') return;
    assign(name, function patched(this: any, ...args: any[]) {
      let index: number;
      if (fork) index = Array.isArray(args[1]) ? 2 : 1;
      else if (args.length >= 2 && Array.isArray(args[1])) index = 2;
      else index = 1;
      if (args.length <= index) {
        while (args.length < index) args.push(undefined);
        args.push({ windowsHide: true });
      } else if (typeof args[index] === 'function') {
        args.splice(index, 0, { windowsHide: true });
      } else {
        args[index] = fix(args[index]);
      }
      return original.apply(this, args);
    });
  };

  const patchExec = (name: string) => {
    const original = anyCp[name];
    if (typeof original !== 'function') return;
    assign(name, function patched(this: any, ...args: any[]) {
      const index = 1;
      if (args.length <= index) args.push({ windowsHide: true });
      else if (typeof args[index] === 'function') args.splice(index, 0, { windowsHide: true });
      else args[index] = fix(args[index]);
      return original.apply(this, args);
    });
  };

  const patchExecFile = (name: string) => {
    const original = anyCp[name];
    if (typeof original !== 'function') return;
    assign(name, function patched(this: any, ...args: any[]) {
      const index = Array.isArray(args[1]) ? 2 : 1;
      if (args.length <= index) {
        while (args.length < index) args.push(undefined);
        args.push({ windowsHide: true });
      } else if (typeof args[index] === 'function') {
        args.splice(index, 0, { windowsHide: true });
      } else {
        args[index] = fix(args[index]);
      }
      return original.apply(this, args);
    });
  };

  patchSpawn('spawn', false);
  patchSpawn('spawnSync', false);
  patchSpawn('fork', true);
  patchExec('exec');
  patchExec('execSync');
  patchExecFile('execFile');
  patchExecFile('execFileSync');
  installed = true;
}
