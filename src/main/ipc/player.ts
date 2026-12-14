import { ipcMain, type BrowserWindow } from "electron";
import { IPC } from "@shared/ipc";
import { registerPlayerHeaderOrigin, registerPlayerHeaders, unregisterPlayerHeaders } from "../playerHeaders";
import { resolveFinalStreamUrl } from "../playerStream";

export function registerPlayerHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle(IPC.playerRegisterHeaders, (_e, url: string, headers: Record<string, string> | null) =>
    registerPlayerHeaders(url, headers),
  );
  ipcMain.handle(IPC.playerRegisterHeaderOrigin, (_e, sessionId: string, url: string) =>
    registerPlayerHeaderOrigin(sessionId, url),
  );
  ipcMain.handle(IPC.playerUnregisterHeaders, (_e, sessionId: string) => unregisterPlayerHeaders(sessionId));
  // Chromium's own socket preconnect, in the session the player's requests go out through.
  ipcMain.handle(IPC.playerPreconnect, (event, origins: unknown) => {
    if (!Array.isArray(origins)) return;
    for (const origin of origins) {
      if (typeof origin === "string" && /^https?:\/\//i.test(origin)) event.sender.session.preconnect({ url: origin, numSockets: 1 });
    }
  });
  ipcMain.handle(IPC.playerResolveStreamUrl, (_e, url: string, headers: Record<string, string> | null) =>
    resolveFinalStreamUrl(url, headers),
  );

  ipcMain.handle(IPC.playerCaptureFrame, async () => {
    const mainWindow = getWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    // Read decoded video pixels, not the composited window (which includes controls).
    // Execute inside each frame so an embedded player's own video can be inspected too.
    // If a stream forbids canvas export, keep the previous thumbnail rather than
    // falling back to a screenshot containing controls, menus, or advertisements.
    for (const frame of mainWindow.webContents.mainFrame.framesInSubtree) {
      try {
        const dataUrl = await frame.executeJavaScript(`(() => {
          const videos = [...document.querySelectorAll('video')]
            .filter(v => v.readyState >= 2 && v.videoWidth && v.videoHeight && !v.seeking && v.getClientRects().length)
            .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
          for (const video of videos) {
            try {
              const canvas = document.createElement('canvas');
              canvas.width = 400;
              canvas.height = Math.max(1, Math.round(400 * video.videoHeight / video.videoWidth));
              const context = canvas.getContext('2d');
              if (!context) continue;
              context.drawImage(video, 0, 0, canvas.width, canvas.height);
              return canvas.toDataURL('image/jpeg', 0.8);
            } catch { /* Cross-origin or protected video: do not capture the UI. */ }
          }
          return null;
        })()`);
        if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/jpeg;base64,")) return dataUrl;
      } catch { /* A navigating or detached iframe can disappear during capture. */ }
    }
    return null;
  });
}
