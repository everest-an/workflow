import { ipcMain } from 'electron';
import { LiveService, LiveAskInput } from '../live/live-service';

export interface LiveHandlerOptions {
  home: string;
  storageRoot: string;
}

export function registerLiveHandlers(options: LiveHandlerOptions): LiveService {
  const service = new LiveService({ home: options.home, storageRoot: options.storageRoot });

  ipcMain.handle('live:status', () => service.status());
  ipcMain.handle('live:context', () => service.getContext());
  ipcMain.handle('live:ask', (_event, input: LiveAskInput) => service.ask(input || { question: '' }));
  ipcMain.handle('live:listen', (_event, culture: string) => service.listen(culture || 'zh-CN'));
  ipcMain.handle('live:speak', (_event, text: string, voice: string, culture: string) => service.speak(text, voice, culture || 'zh-CN'));
  ipcMain.handle('live:stop-speak', () => service.stopSpeak());
  ipcMain.handle('live:set-key', (_event, key: string) => service.setApiKey(key));

  return service;
}
