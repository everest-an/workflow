import { ipcMain, type WebContents } from 'electron';
import { abortFastChat, runFastChat, type FastChatRequest } from '../fast-chat/fast-chat-service';

export function registerFastChatHandlers(): void {
  ipcMain.handle('chat:fast-send', async (event, request: FastChatRequest) => {
    const sender: WebContents = event.sender;
    return runFastChat(request, (chunk) => {
      try {
        if (!sender.isDestroyed()) sender.send('chat:fast-chunk', chunk);
      } catch {
        // renderer closed mid-stream
      }
    });
  });

  ipcMain.handle('chat:fast-abort', (_event, requestId: string) => {
    abortFastChat(String(requestId || ''));
    return { success: true };
  });
}
