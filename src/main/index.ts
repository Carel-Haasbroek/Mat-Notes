import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import { SESSIONS_DIR } from '@shared/api';
import { registerIpc } from './ipc.ts';
import { Log } from './log.ts';
import { showSplash } from './splash.ts';
import { createServer, rendererFiles, type MediaServer } from './storage/server.ts';
import { Vaults } from './storage/vaults.ts';
import { VaultStore } from './storage/vaultstore.ts';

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

/* a shipped app never takes test-only folder markings */
if (app.isPackaged) delete process.env.MAT_NOTES_TEST_READONLY;

/* One window per machine: a second launch brings the first one forward instead of
   opening another copy that could write the same files. */
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let splash: BrowserWindow | null = null;
let media: MediaServer | null = null;
let port = 0;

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

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    /* the splash goes once the app is on screen */
    if (splash && !splash.isDestroyed()) splash.destroy();
    splash = null;
  });

  /* Links open in the user's browser, never inside the app window. */
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  /* electron-vite sets this while `npm run dev` is running, for hot reload. Otherwise
     the window comes from the local server rather than file://: YouTube refuses to
     embed into a page with no origin, and http://127.0.0.1 gives it one. */
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadURL('http://127.0.0.1:' + port + '/');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  splash = showSplash();
  /*
   * The vault list is this machine's, in userData. On a first run the first vault is a
   * folder in userData too, so there is always somewhere to save; shared folders are
   * added beside it. Each vault keeps its sessions in its Sessions folder.
   */
  const userData = app.getPath('userData');
  const firstVault = join(userData, 'Notes');
  mkdirSync(firstVault, { recursive: true });
  const vaults = new Vaults(userData, firstVault);
  const store = new VaultStore(vaults, join(userData, 'prefs.json'), SESSIONS_DIR);

  media = createServer({ root: join(__dirname, '../renderer'), index: 'index.html', isServable: rendererFiles });
  port = await media.listen();

  /* errors go to userData/logs; nothing leaves this computer unless the person sends it */
  const log = new Log(join(userData, 'logs'), app.getVersion());
  log.places(vaults.list());
  process.on('uncaughtExceptionMonitor', (err) => log.error('In the app: ' + err.message, err.stack ?? ''));
  process.on('unhandledRejection', (why) => {
    const err = why instanceof Error ? why : new Error(String(why));
    log.error('In the app, not handled: ' + err.message, err.stack ?? '');
  });
  app.on('render-process-gone', (_e, _wc, d) => log.error('The window stopped: ' + d.reason + ' (exit ' + d.exitCode + ')'));
  app.on('child-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit') log.warn('A helper process stopped: ' + d.type + ', ' + d.reason);
  });

  registerIpc({ vaults, store, media, log, port: () => port, window: () => mainWindow });
  for (const v of vaults.list()) {
    console.log('[vault] ' + v.name + '  ' + v.path + (v.available ? '' : '  (NOT FOUND)') + (v.isDefault ? '  [default]' : ''));
  }
  createWindow();
});

app.on('window-all-closed', () => {
  media?.server.close();
  app.quit();
});
