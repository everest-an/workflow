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
    // Small local models run with an 8–16k context. The full coding tool
    // catalog (~25k prompt tokens with memory recall) overflows before the first
    // reply, so give the local agent the lean profile plus exec + Awareness.
    merged.agents.defaults.thinkingDefault = 'off';
    merged.tools = {
      ...(merged.tools || {}),
      profile: 'minimal',
      alsoAllow: [
        'exec',
        'awareness_init',
        'awareness_recall',
        'awareness_lookup',
        'awareness_record',
        'awareness_get_agent_prompt',
      ],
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
