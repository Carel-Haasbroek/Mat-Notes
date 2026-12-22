import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { Channels, type AppInfo } from '@shared/api';

/*
 * Mat Notes keeps its own data folder (%APPDATA%\mat-notes), never Video Notes'.
 * The name comes from package.json's "name"; it is set here explicitly so a rename of
 * the product can never quietly move everyone's settings.
 */
app.setName('Mat Notes');
app.setPath('userData', join(app.getPath('appData'), 'mat-notes'));

/* Tests point this at a temporary folder, so they never read or write real settings. */
if (process.env.MAT_NOTES_USER_DATA) {
  app.setPath('userData', process.env.MAT_NOTES_USER_DATA);
}

/* One window per machine: a second launch brings the first one forward instead of
   opening another copy that could write the same files. */
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Mat Notes',
    backgroundColor: '#171326',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  /* Links open in the user's browser, never inside the app window. */
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  /* electron-vite sets this while `npm run dev` is running, for hot reload. */
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc(): void {
  ipcMain.handle(Channels.appInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    packaged: app.isPackaged
  }));
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  registerIpc();
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});
