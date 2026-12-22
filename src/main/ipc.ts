/*
 * The main-process end of the bridge: one handler per channel in src/shared/api.ts.
 *
 * Everything that touches a folder goes through the vault store, so the window never
 * names a path it was not given. The two exceptions are a video the user picked in a
 * dialog (only then may the local server stream it) and a saved video path the window
 * asks to check, which is likewise only streamed once it is known to be a file.
 */
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { app, dialog, ipcMain, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import {
  Channels as C,
  RELEASES_API,
  parseRelease,
  type AppInfo,
  type UpdateInfo,
  type VaultInfo,
  type VideoFile
} from '@shared/api';
import type { MediaServer } from './storage/server.ts';
import type { Vaults } from './storage/vaults.ts';
import type { VaultStore } from './storage/vaultstore.ts';

export interface Services {
  vaults: Vaults;
  store: VaultStore;
  media: MediaServer;
  port: () => number;
  window: () => BrowserWindow | null;
}

const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'avi', 'ogv'];

/*
 * App tests cannot click a native file dialog, so a build run from source may be handed
 * the answers instead: MAT_NOTES_TEST_PICK is a JSON list of paths, used one per dialog.
 * A packaged app ignores it, so nobody can script what a shipped app picks.
 */
const testPicks: string[] | null = (() => {
  if (app.isPackaged || !process.env.MAT_NOTES_TEST_PICK) return null;
  try {
    const v: unknown = JSON.parse(process.env.MAT_NOTES_TEST_PICK);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
})();

/*
 * Where a deleted session's files go: the Recycle Bin. App tests set MAT_NOTES_TEST_TRASH
 * to a folder instead, so a test run never fills anyone's real Recycle Bin; a packaged
 * app ignores it.
 */
const testTrash: string | null = !app.isPackaged && process.env.MAT_NOTES_TEST_TRASH ? process.env.MAT_NOTES_TEST_TRASH : null;

async function toTrash(item: string): Promise<void> {
  if (!testTrash) return shell.trashItem(item);
  fs.mkdirSync(testTrash, { recursive: true });
  fs.renameSync(item, path.join(testTrash, Date.now() + '-' + path.basename(item)));
}

async function pick(win: BrowserWindow | null, options: OpenDialogOptions): Promise<string | null> {
  if (testPicks) return testPicks.shift() ?? null;
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled || !r.filePaths.length ? null : (r.filePaths[0] ?? null);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export function registerIpc(s: Services): void {
  /* ---------- app ---------- */
  ipcMain.handle(C.appInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    packaged: app.isPackaged
  }));

  /* A check, not an updater: it reports what is out there and the user's own browser
     does any download. Every failure is null, since it must never interrupt startup. */
  ipcMain.handle(C.checkUpdate, () =>
    new Promise<UpdateInfo | null>((resolve) => {
      const req = https.get(RELEASES_API, { headers: { 'User-Agent': 'Mat-Notes' } }, (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString('utf8')));
        res.on('end', () => resolve(res.statusCode === 200 ? parseRelease(body) : null));
      });
      req.on('error', () => resolve(null));
      req.setTimeout(5000, () => {
        req.destroy();
        resolve(null);
      });
    })
  );

  ipcMain.handle(C.openExternal, (_e, url: unknown) => {
    if (!/^https?:\/\//i.test(str(url))) return false;
    void shell.openExternal(str(url));
    return true;
  });

  /* ---------- storage ---------- */
  ipcMain.handle(C.storeGet, (_e, key: unknown) => s.store.get(str(key)));
  ipcMain.handle(C.storeSet, (_e, key: unknown, value: unknown) => s.store.set(str(key), str(value)));
  ipcMain.handle(C.storeKeys, () => s.store.keys());
  ipcMain.handle(C.storeDelete, (_e, key: unknown) => s.store.delete(str(key)));
  ipcMain.handle(C.storeAuthor, (_e, author: unknown) => {
    s.store.setAuthor(str(author));
    return true;
  });

  /* ---------- vaults ---------- */
  ipcMain.handle(C.vaultList, () => vaultRows(s));
  ipcMain.handle(C.vaultAdd, async () => {
    const dir = await pick(s.window(), {
      title: 'Choose a folder to keep notes in',
      properties: ['openDirectory', 'createDirectory']
    });
    if (!dir) return null;
    const added = s.vaults.add(dir);
    return { vault: added.vault, added: added.added, list: vaultRows(s) };
  });
  ipcMain.handle(C.vaultRename, (_e, id: unknown, name: unknown) => {
    s.vaults.rename(str(id), str(name));
    return vaultRows(s);
  });
  /* Forgets the vault. The folder is left exactly where it is - it holds someone's work,
     and removing a row from a list is not a request to delete it. */
  ipcMain.handle(C.vaultRemove, (_e, id: unknown) => {
    const ok = s.vaults.remove(str(id));
    if (ok) s.store.forget(str(id));
    return { ok, list: vaultRows(s) };
  });
  ipcMain.handle(C.vaultDefault, (_e, id: unknown) => {
    s.vaults.setDefault(str(id));
    return vaultRows(s);
  });
  ipcMain.handle(C.vaultReveal, (_e, id: unknown) => {
    const v = s.vaults.byId(str(id));
    if (!v || !s.vaults.available(v)) return false;
    void shell.openPath(v.path);
    return true;
  });

  /* ---------- folders and sessions ---------- */
  ipcMain.handle(C.folderList, (_e, id: unknown) => s.store.folders(str(id)));
  ipcMain.handle(C.folderAccess, (_e, id: unknown) => s.store.folderAccess(str(id)));
  ipcMain.handle(C.folderCreate, (_e, id: unknown, rel: unknown) => s.store.createFolder(str(id), str(rel)));
  ipcMain.handle(C.folderRename, (_e, id: unknown, a: unknown, b: unknown) =>
    s.store.renameFolder(str(id), str(a), str(b))
  );
  ipcMain.handle(C.folderRemove, (_e, id: unknown, rel: unknown) => s.store.removeFolder(str(id), str(rel)));
  ipcMain.handle(C.sessionMove, (_e, key: unknown, group: unknown) => s.store.moveSession(str(key), str(group)));
  ipcMain.handle(C.sessionToVault, (_e, key: unknown, to: unknown, group: unknown) =>
    s.store.moveSessionToVault(str(key), str(to), str(group))
  );
  ipcMain.handle(C.sessionWritable, (_e, key: unknown) => s.store.sessionWritable(str(key)));
  /* One at a time, stopping at the first that fails: whatever already went is in the
     Recycle Bin, and the session stays listed so nothing looks gone that is not. */
  ipcMain.handle(C.sessionTrash, async (_e, key: unknown) => {
    const plan = s.store.deletePlan(str(key));
    if (!plan) return { ok: false, reason: 'The vault is not available.' };
    for (const item of plan.items) {
      try {
        await toTrash(item);
      } catch (err) {
        return { ok: false, reason: 'Could not move ' + path.basename(item) + ' to the Recycle Bin: ' + String((err as Error).message || err) };
      }
    }
    plan.finish();
    return { ok: true };
  });

  /* ---------- videos ---------- */
  ipcMain.handle(C.videoOpen, async () => {
    const file = await pick(s.window(), {
      title: 'Choose a video',
      properties: ['openFile'],
      filters: [
        { name: 'Video', extensions: VIDEO_EXTENSIONS },
        { name: 'All files', extensions: ['*'] }
      ]
    });
    return file ? describeVideo(s, file) : null;
  });
  ipcMain.handle(C.videoStat, (_e, file: unknown) => (str(file) ? describeVideo(s, str(file)) : null));
}

/* Counting sessions means opening the vault, so it is done here rather than asked of
   the window. An unavailable vault reports none rather than failing: a Drive folder
   that has not synced yet is normal, not broken. */
function vaultRows(s: Services): VaultInfo[] {
  return s.vaults.list().map((v) => {
    let sessions = 0;
    if (v.available) {
      try {
        const fs = s.store.storeFor(v.id);
        const lib: unknown = fs ? JSON.parse(fs.get('vnotes:index') || '[]') : [];
        sessions = Array.isArray(lib) ? lib.length : 0;
      } catch {
        sessions = 0;
      }
    }
    return { ...v, sessions };
  });
}

function describeVideo(s: Services, file: string): VideoFile | null {
  if (!path.isAbsolute(file)) return null;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  s.media.allow(file); /* only now may it be served */
  return {
    path: file,
    name: path.basename(file),
    size: stat.size,
    url: 'http://127.0.0.1:' + s.port() + '/media?p=' + Buffer.from(file, 'utf8').toString('base64url')
  };
}
