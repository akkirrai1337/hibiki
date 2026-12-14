import { ipcMain, type BrowserWindow } from "electron";
import { IPC } from "@shared/ipc";

/** The app's own title bar buttons (TitleBar.tsx). */
export function registerWindowHandlers(getWindow: () => BrowserWindow | null): void {
  // `-webkit-app-region: drag` correctly detects the drag region even while maximized, but the
  // native "unmaximize and follow the cursor" behavior a real OS titlebar gives for free just
  // doesn't happen on Windows for a frameless+titleBarOverlay window - confirmed live, nothing
  // moves at all. Synchronous (sendSync, not invoke) so this runs to completion - unmaximizing the
  // window - before Chromium's own native drag-intent handling for this same mousedown can decide
  // "maximized, nothing to drag" and give up on it.
  ipcMain.on(IPC.windowUnmaximizeForDrag, (event, cursorX: number) => {
    const mainWindow = getWindow();
    if (mainWindow?.isMaximized()) {
      // Keep the cursor at the same relative X fraction across the titlebar it had before,
      // instead of the window jumping to align its edge under the cursor - matches how a real OS
      // drag-to-restore "peels" the window off from under the pointer.
      const [maximizedWidth] = mainWindow.getSize();
      const fraction = cursorX / maximizedWidth;
      mainWindow.unmaximize();
      const [restoredWidth] = mainWindow.getSize();
      mainWindow.setPosition(Math.round(cursorX - restoredWidth * fraction), 0);
    }
    event.returnValue = true;
  });

  // The custom minimize/maximize/close buttons TitleBar.tsx draws (see the comment on
  // createWindow in index.ts for why they're not the OS's own titleBarOverlay ones) - plain
  // fire-and-forget commands, `on`/`send` rather than `handle`/`invoke` since the renderer has
  // nothing to wait on a response for.
  ipcMain.on(IPC.windowMinimize, () => getWindow()?.minimize());
  ipcMain.on(IPC.windowToggleMaximize, () => {
    const mainWindow = getWindow();
    if (mainWindow?.isMaximized()) mainWindow.unmaximize();
    else mainWindow?.maximize();
  });
  ipcMain.on(IPC.windowClose, () => getWindow()?.close());
  ipcMain.handle(IPC.windowIsMaximized, () => getWindow()?.isMaximized() ?? false);
  ipcMain.handle(IPC.windowIsFullScreen, () => getWindow()?.isFullScreen() ?? false);
}
