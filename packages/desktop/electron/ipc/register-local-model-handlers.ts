import path from 'path';
import os from 'os';
import { app, BrowserWindow, ipcMain } from 'electron';
import { mergeDesktopOpenClawConfig } from '../desktop-openclaw-config';
import { readJsonFileWithBom, safeWriteJsonFile } from '../json-file';
import { LocalModelManager, defaultLocalModelDir } from '../local-model/manager';
import type { LocalModelStatus } from '../local-model/manager';

let manager: LocalModelManager | null = null;

function broadcast(status: LocalModelStatus) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('local-model:status', status);
    }
  }
}

function writeLocalProvider(patch: Record<string, any>): void {
  const homedir = os.homedir();
  const configPath = path.join(homedir, '.openclaw', 'openclaw.json');
  const existing = readJsonFileWithBom<Record<string, any>>(configPath) || {};
  const merged = mergeDesktopOpenClawConfig(existing, patch, homedir);
  safeWriteJsonFile(configPath, merged);
}

export function getLocalModelManager(): LocalModelManager {
  if (!manager) {
    manager = new LocalModelManager({
      dataDir: defaultLocalModelDir(app.getPath('userData')),
      onProviderReady: (patch) => writeLocalProvider(patch as Record<string, any>),
      logger: (line) => console.log(line),
    });
    manager.on('status', broadcast);
  }
  return manager;
}

export function registerLocalModelHandlers(): void {
  const mgr = getLocalModelManager();

  ipcMain.handle('local-model:get-status', () => mgr.getStatus());

  ipcMain.handle('local-model:ensure', async (_event, input?: { modelId?: string }) => {
    return mgr.ensure(input?.modelId);
  });

  ipcMain.handle('local-model:stop', () => {
    mgr.stop();
    return mgr.getStatus();
  });

  ipcMain.handle('local-model:retune', async () => {
    return mgr.retune();
  });
}

/** Called on app shutdown so llama-server never outlives the desktop app. */
export function stopLocalModel(): void {
  manager?.stop();
}
