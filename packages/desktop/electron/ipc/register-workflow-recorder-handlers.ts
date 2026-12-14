import path from 'path';
import { ipcMain, shell } from 'electron';
import { WorkflowRecorderService } from '../workflow-recorder/recorder-service';
import { RecorderStartOptions } from '../workflow-recorder/types';

export interface WorkflowRecorderHandlerOptions {
  home: string;
  storageRoot: string;
}

export function registerWorkflowRecorderHandlers(options: WorkflowRecorderHandlerOptions): WorkflowRecorderService {
  const service = new WorkflowRecorderService({
    storageRoot: options.storageRoot,
    skillsRoot: path.join(options.home, '.openclaw', 'skills'),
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

  return service;
}
