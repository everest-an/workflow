import path from 'path';
import { ipcMain, shell } from 'electron';
import { WorkflowRecorderService } from '../workflow-recorder/recorder-service';
import { WorkflowReplayService, ReplayOptions } from '../workflow-recorder/replay-service';
import { RecorderStartOptions } from '../workflow-recorder/types';

export interface WorkflowRecorderHandlerOptions {
  home: string;
  storageRoot: string;
}

export interface WorkflowRecorderHandlers {
  service: WorkflowRecorderService;
  replay: WorkflowReplayService;
  shutdown: () => Promise<void>;
}

export function registerWorkflowRecorderHandlers(options: WorkflowRecorderHandlerOptions): WorkflowRecorderHandlers {
  const service = new WorkflowRecorderService({
    storageRoot: options.storageRoot,
    skillsRoot: path.join(options.home, '.openclaw', 'skills'),
    home: options.home,
  });
  const replay = new WorkflowReplayService({
    sessionDir: (id) => service.sessionPath(id),
  });

  ipcMain.handle('workflow-recorder:start', async (_event, startOptions?: RecorderStartOptions) => {
    return service.start(startOptions || {});
  });

  ipcMain.handle('workflow-recorder:stop', async () => {
    return service.stop();
  });

  ipcMain.handle('workflow-recorder:status', () => {
    return service.status();
  });

  ipcMain.handle('workflow-recorder:list', () => {
    return { success: true, sessions: service.listSessions() };
  });

  ipcMain.handle('workflow-recorder:get', (_event, id: string) => {
    return service.getSession(id);
  });

  ipcMain.handle('workflow-recorder:analyze', (_event, id: string) => {
    return service.analyze(id);
  });

  ipcMain.handle('workflow-recorder:distill', (_event, id: string, episodeId: string) => {
    return service.distill(id, episodeId);
  });

  ipcMain.handle('workflow-recorder:install-skill', (_event, id: string, episodeId: string) => {
    return service.installSkill(id, episodeId);
  });

  ipcMain.handle('workflow-recorder:replay', async (_event, id: string, episodeId: string, replayOptions?: ReplayOptions) => {
    return replay.start(id, episodeId, replayOptions || { mode: 'dry-run' });
  });

  ipcMain.handle('workflow-recorder:replay-approve', async (_event, id: string, episodeId: string, variables?: Record<string, string>) => {
    return replay.approve(id, episodeId, variables);
  });

  ipcMain.handle('workflow-recorder:replay-stop', (_event, id: string, episodeId: string) => {
    return replay.stop(id, episodeId);
  });

  ipcMain.handle('workflow-recorder:replay-report', (_event, id: string, episodeId: string) => {
    return replay.getReport(id, episodeId);
  });

  ipcMain.handle('workflow-recorder:delete', (_event, id: string) => {
    return service.deleteSession(id);
  });

  ipcMain.handle('workflow-recorder:open', async (_event, id: string, episodeId?: string) => {
    const base = service.sessionPath(id);
    const target = episodeId
      ? path.join(base, 'distilled', episodeId)
      : base;
    try {
      const error = await shell.openPath(target);
      return error ? { success: false, error } : { success: true, path: target };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  return {
    service,
    replay,
    shutdown: async () => {
      await replay.shutdown();
      await service.shutdown();
    },
  };
}
