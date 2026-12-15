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

  // Out-of-the-box default: only claim the primary model slot when the user has
  // not configured one yet (or already points at the bundled local model).
  const localId = patch?.models?.providers?.['workflow-local']?.models?.[0]?.id;
  const currentPrimary: string | undefined = merged?.agents?.defaults?.model?.primary;
  if (localId && (!currentPrimary || currentPrimary.startsWith('workflow-local/'))) {
    merged.agents = merged.agents || {};
    merged.agents.defaults = merged.agents.defaults || {};
    merged.agents.defaults.model = merged.agents.defaults.model || {};
    merged.agents.defaults.model.primary = `workflow-local/${localId}`;
    // Small local models run with a 16–32k context. The full coding tool catalog
    // (~25k prompt tokens) overflows before the first reply, and each extra tool
    // gives a 3B model another chance to loop; keep only exec on top of the
    // minimal profile. Auto-recall (cloud memory lookup, ~7–12s per turn) is
    // turned off for the local model so simple replies are not blocked on network;
    // turn capture still works.
    merged.agents.defaults.thinkingDefault = 'off';
    merged.tools = {
      ...(merged.tools || {}),
      profile: 'minimal',
      alsoAllow: ['exec'],
    };
    merged.plugins = merged.plugins || {};
    merged.plugins.entries = merged.plugins.entries || {};
    const memoryEntry = merged.plugins.entries['openclaw-memory'] || { enabled: true, config: {} };
    merged.plugins.entries['openclaw-memory'] = {
      ...memoryEntry,
      config: {
        ...(memoryEntry.config || {}),
        autoRecall: false,
      },
    };
  }

  safeWriteJsonFile(configPath, merged);
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('local-model:provider-ready', {
        provider: 'workflow-local',
        modelId: localId || '',
        baseUrl: patch?.models?.providers?.['workflow-local']?.baseUrl || '',
      });
    }
  }
}

/** Restart the local model on app launch when it was configured previously. */
export function autoStartLocalModelIfConfigured(): void {
  try {
    const configPath = path.join(os.homedir(), '.openclaw', 'openclaw.json');
    const config = readJsonFileWithBom<Record<string, any>>(configPath);
    const provider = config?.models?.providers?.['workflow-local'];
    if (!provider) return;
    void getLocalModelManager().ensure().catch(() => undefined);
  } catch {
    // Best-effort: a missing/broken config must never block startup.
  }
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
