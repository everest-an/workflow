'use strict';

/**
 * Force every child process spawned by Node on Windows to be windowless.
 *
 * OpenClaw and npm spawn short-lived cmd/node processes during plugin setup,
 * gateway restarts and channel login. Node's default is `windowsHide: false`,
 * so each of those flashes a console window even when WorkFlow itself is
 * windowless. This preload is injected through NODE_OPTIONS into every bundled
 * OpenClaw / npm / daemon process, so their grandchildren inherit the fix too.
 */

const cp = require('child_process');

if (process.platform === 'win32') {
  const hidden = (options) => {
    if (options && typeof options === 'object' && !Array.isArray(options)) {
      return { ...options, windowsHide: true };
    }
    return { windowsHide: true };
  };

  const patchSpawnLike = (name, isFork) => {
    const original = cp[name];
    if (typeof original !== 'function') return;
    cp[name] = function patchedSpawn(...args) {
      let index;
      if (isFork) {
        index = Array.isArray(args[1]) ? 2 : 1;
      } else if (args.length >= 2 && Array.isArray(args[1])) {
        index = 2;
      } else {
        index = 1;
      }
      if (args.length <= index) {
        while (args.length < index) args.push(undefined);
        args.push({ windowsHide: true });
      } else if (typeof args[index] === 'function') {
        args.splice(index, 0, { windowsHide: true });
      } else {
        args[index] = hidden(args[index]);
      }
      return original.apply(this, args);
    };
  };

  const patchExecLike = (name) => {
    const original = cp[name];
    if (typeof original !== 'function') return;
    cp[name] = function patchedExec(...args) {
      const index = args.length >= 2 && typeof args[1] === 'object' && args[1] !== null
        ? 1
        : (typeof args[1] === 'function' ? 1 : 1);
      if (args.length <= index) {
        args.push({ windowsHide: true });
      } else if (typeof args[index] === 'function') {
        args.splice(index, 0, { windowsHide: true });
      } else {
        args[index] = hidden(args[index]);
      }
      return original.apply(this, args);
    };
  };

  const patchExecFileLike = (name) => {
    const original = cp[name];
    if (typeof original !== 'function') return;
    cp[name] = function patchedExecFile(...args) {
      const index = Array.isArray(args[1]) ? 2 : 1;
      if (args.length <= index) {
        while (args.length < index) args.push(undefined);
        args.push({ windowsHide: true });
      } else if (typeof args[index] === 'function') {
        args.splice(index, 0, { windowsHide: true });
      } else {
        args[index] = hidden(args[index]);
      }
      return original.apply(this, args);
    };
  };

  patchSpawnLike('spawn', false);
  patchSpawnLike('spawnSync', false);
  patchSpawnLike('fork', true);
  patchExecLike('exec');
  patchExecLike('execSync');
  patchExecFileLike('execFile');
  patchExecFileLike('execFileSync');
}
