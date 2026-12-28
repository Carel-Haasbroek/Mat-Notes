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
import type { Log } from './log.ts';
import { app, dialog, ipcMain, shell, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron';
import { stamp, safeFileName } from '@shared/backup';
import { checkImport, openReadOnly, overlaps, runImport, videoNotesPrefs, videoNotesVaults } from './importer.ts';
import { randomUUID } from 'node:crypto';
import { Systems } from './systems.ts';
import { importRecap, listRecaps } from './recapImport.ts';
import { embedKind } from '@shared/markdown';
import { copyMapTo } from './studyCopy.ts';
import { writePhoneExport } from './phoneExport.ts';
import { registerEditor } from './editorIpc.ts';

/* this run of the app, for telling its own edit locks from others' */
const SESSION = randomUUID();
const heldLocks = new Map<string, Systems>();
import { VIDEO, ZIP_LIMIT, ZIP_MAX_FILES, listFiles, readZip, writeZip } from './zip.ts';
import {
  Channels as C,
  RELEASES_API,
  parseRelease,
  type AppInfo,
  type EmbedInfo,
  type UpdateInfo,
  type VaultInfo,
  type VideoFile
} from '@shared/api';
import type { MediaServer } from './storage/server.ts';
import type { Vaults } from './storage/vaults.ts';
import type { VaultStore } from './storage/vaultstore.ts';

export interface Services {
  vaults: Vaults;
  log: Log;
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

/* A save dialog; app tests answer it from the same list as open dialogs. */
async function saveTo(win: BrowserWindow | null, options: SaveDialogOptions): Promise<string | null> {
  if (testPicks) return testPicks.shift() ?? null;
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  return r.canceled || !r.filePath ? null : r.filePath;
}

/* Video Notes' data folder; a source build can be pointed at a test one */
/* the old Recap Tool keeps its recaps in Documents\BJJ Recap Tool; tests point elsewhere */
function recapToolDir(): string {
  const test = process.env.MAT_NOTES_RECAP_DIR;
  if (test && !app.isPackaged) return test;
  return path.join(app.getPath('documents'), 'BJJ Recap Tool');
}

function videoNotesDir(): string {
  const test = process.env.MAT_NOTES_VIDEO_NOTES_DIR;
  if (test && !app.isPackaged) return test;
  return path.join(app.getPath('appData'), 'video-notes');
}

/* the largest backup file Import backup will read */
const OPEN_TEXT_MAX = 512 * 1024 * 1024;

/* What goes in a vault backup: everything in the vault folder except the app's own
   scratch files and, unless asked for, video files. */
function vaultFiles(root: string, name: string, includeVideos: boolean) {
  return listFiles(root, safeFileName(name, 'Vault') + '/', (rel) => {
    const base = rel.split('/').pop() ?? '';
    if (base.endsWith('.part') || base.endsWith('.tmp') || base === 'desktop.ini' || base === 'Thumbs.db') return true;
    if (base.startsWith('.~lock') || rel.startsWith('.git/') || rel === '.git') return true;
    return !includeVideos && VIDEO.test(base);
  });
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
  /* tests never reach the network: a build run from source with a test data folder is
     answered with MAT_NOTES_TEST_UPDATE ("1.9.0"), or not at all */
  const testUpdate = !app.isPackaged && process.env.MAT_NOTES_USER_DATA ? (process.env.MAT_NOTES_TEST_UPDATE ?? '') : null;
  ipcMain.handle(C.checkUpdate, () =>
    testUpdate !== null
      ? Promise.resolve<UpdateInfo | null>(testUpdate ? { latest: testUpdate, url: 'https://github.com/Carel-Haasbroek/Mat-Notes/releases' } : null)
      : new Promise<UpdateInfo | null>((resolve) => {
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

  /* ---------- the logs: things done, errors, and a report to send in ---------- */
  ipcMain.on(C.logEvent, (_e, what: unknown) => s.log.crumb(str(what)));
  ipcMain.on(C.logError, (_e, message: unknown, detail: unknown) => {
    s.log.places(s.vaults.list());
    s.log.error('In the window: ' + str(message), str(detail));
  });
  const report = (): string => {
    s.log.places(s.vaults.list());
    return s.log.report({ platform: process.platform, arch: process.arch, electron: process.versions.electron ?? '' });
  };
  ipcMain.handle(C.logReport, () => report());
  ipcMain.handle(C.logSave, async () => {
    const file = await saveTo(s.window(), {
      title: 'Save a problem report',
      defaultPath: path.join(app.getPath('desktop'), 'Mat Notes problem report ' + new Date().toISOString().slice(0, 10) + '.txt'),
      filters: [{ name: 'Text', extensions: ['txt'] }]
    });
    if (!file) return null;
    fs.writeFileSync(file, report(), 'utf8');
    return file;
  });
  ipcMain.handle(C.logFolder, () => {
    fs.mkdirSync(s.log.dir, { recursive: true });
    void shell.openPath(s.log.dir);
    return true;
  });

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

  /* ---------- whole-vault backup ---------- */
  ipcMain.handle(C.vaultBackupPlan, (_e, id: unknown) => {
    const v = s.vaults.byId(str(id));
    if (!v || !s.vaults.available(v)) return null;
    const all = vaultFiles(v.path, v.name, true);
    let bytes = 0;
    let videos = 0;
    let videoBytes = 0;
    for (const f of all) {
      const size = fs.statSync(f.abs).size;
      if (VIDEO.test(f.name)) {
        videos++;
        videoBytes += size;
      } else bytes += size;
    }
    return { name: v.name, files: all.length - videos, bytes, videos, videoBytes };
  });

  ipcMain.handle(C.vaultBackup, async (_e, id: unknown, withVideos: unknown) => {
    const v = s.vaults.byId(str(id));
    if (!v || !s.vaults.available(v)) return { ok: false, reason: 'That vault is not available.' };
    const dir = await pick(s.window(), { title: 'Choose where to save the backup', properties: ['openDirectory', 'createDirectory'] });
    if (!dir) return null;
    const files = vaultFiles(v.path, v.name, withVideos === true);
    const size = files.reduce((t, f) => t + fs.statSync(f.abs).size, 0);
    if (size > ZIP_LIMIT || files.length > ZIP_MAX_FILES) {
      return { ok: false, reason: 'That is more than one zip file can hold (4 GB or 65,535 files). Leave the videos out, or copy the vault folder instead.' };
    }
    /* never inside the vault itself, or the backup would try to hold itself */
    const inside = path.relative(v.path, dir);
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) {
      return { ok: false, reason: 'Choose a folder outside the vault, so the backup does not end up inside what it is backing up.' };
    }
    let target = path.join(dir, safeFileName(v.name, 'Vault') + ' backup ' + stamp() + '.zip');
    for (let n = 2; fs.existsSync(target); n++) target = target.replace(/( \(\d+\))?\.zip$/, ' (' + n + ').zip');
    try {
      const r = await writeZip(target, files);
      /* read back and checked before it is called done */
      const back = readZip(target);
      if (back.length !== files.length) throw new Error('the zip holds ' + back.length + ' files, not ' + files.length);
      return { ok: true, path: target, files: r.files, bytes: r.bytes };
    } catch (err) {
      return { ok: false, reason: 'The backup could not be made: ' + String((err as Error).message || err) };
    }
  });

  /* ---------- import from Video Notes ---------- */
  ipcMain.handle(C.importSources, () => ({
    vaults: videoNotesVaults(videoNotesDir()),
    prefs: videoNotesPrefs(videoNotesDir())
  }));

  ipcMain.handle(C.importPick, () =>
    pick(s.window(), { title: 'Choose a Video Notes vault folder', properties: ['openDirectory'] })
  );

  /* both ends, checked: the source must be a folder, the target a writable vault, and
     neither inside the other */
  const importEnds = (source: unknown, vaultId: unknown) => {
    const src = str(source);
    const v = s.vaults.byId(str(vaultId));
    if (!v || !s.vaults.available(v)) return { reason: 'That Mat Notes vault is not available.' };
    if (!s.vaults.writable(v)) return { reason: '“' + v.name + '” is read-only, so nothing can be imported into it.' };
    if (!src || !fs.existsSync(src) || !fs.statSync(src).isDirectory()) return { reason: 'That Video Notes folder could not be found.' };
    if (overlaps(src, v.path)) return { reason: 'The Video Notes folder and the Mat Notes vault overlap. Choose folders that are apart.' };
    const target = s.store.storeFor(v.id);
    if (!target) return { reason: 'That Mat Notes vault could not be opened.' };
    return { source: openReadOnly(src), target };
  };

  ipcMain.handle(C.importCheck, (_e, source: unknown, vaultId: unknown) => {
    try {
      const ends = importEnds(source, vaultId);
      if ('reason' in ends) return { ok: false, reason: ends.reason };
      return { ok: true, ...checkImport(ends.source, ends.target) };
    } catch (err) {
      return { ok: false, reason: String((err as Error).message || err) };
    }
  });

  ipcMain.handle(C.importRun, (_e, source: unknown, vaultId: unknown) => {
    try {
      const ends = importEnds(source, vaultId);
      if ('reason' in ends) return { ok: false, reason: ends.reason };
      return runImport(ends.source, ends.target);
    } catch (err) {
      return { ok: false, reason: 'The import stopped: ' + String((err as Error).message || err) };
    }
  });

  /* ---------- maps and pages in a vault's Systems folder ---------- */
  /* the vault's Systems folder, if the vault is known and its folder is there */
  const systemsOf = (id: unknown): Systems | null => {
    const v = s.vaults.byId(str(id));
    return v && s.vaults.available(v) ? new Systems(v.path) : null;
  };
  const failed = (err: unknown) => String((err as Error)?.message || err);
  ipcMain.handle(C.systemsList, (_e, id: unknown) => systemsOf(id)?.listAsync() ?? null);
  ipcMain.handle(C.systemsReadMap, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { error: 'That vault’s folder isn’t there.' };
    try {
      return sys.readMap(str(rel));
    } catch (err) {
      return { error: failed(err) };
    }
  });
  ipcMain.handle(C.systemsWriteMap, (_e, id: unknown, rel: unknown, text: unknown, base: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { ok: false, reason: 'That vault’s folder isn’t there.' };
    try {
      return sys.writeMap(str(rel), str(text), str(base), SESSION);
    } catch (err) {
      return { ok: false, reason: failed(err) };
    }
  });
  ipcMain.handle(C.systemsCreateMap, (_e, id: unknown, name: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { ok: false, reason: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { ok: false, reason: 'This vault is read-only for you.' };
    try {
      return sys.createMap(str(name));
    } catch (err) {
      return { ok: false, reason: failed(err) };
    }
  });
  ipcMain.handle(C.systemsEnsurePage, (_e, id: unknown, title: unknown, folder: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { ok: false, reason: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { ok: false, reason: 'This vault is read-only for you.' };
    try {
      return sys.ensurePage(str(title), str(folder));
    } catch (err) {
      return { ok: false, reason: failed(err) };
    }
  });

  /* files and folders in the tree: each refuses rather than replace anything */
  const change = <T,>(id: unknown, job: (sys: Systems) => T): T | { ok: false; reason: string } => {
    const sys = systemsOf(id);
    if (!sys) return { ok: false, reason: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { ok: false, reason: 'This vault is read-only for you.' };
    try {
      return job(sys);
    } catch (err) {
      return { ok: false, reason: failed(err) };
    }
  };
  ipcMain.handle(C.systemsCreateFolder, (_e, id: unknown, parent: unknown, name: unknown) => change(id, (sys) => sys.createFolder(str(parent), str(name))));
  ipcMain.handle(C.systemsRenamePath, (_e, id: unknown, rel: unknown, name: unknown) => change(id, (sys) => sys.renamePath(str(rel), str(name))));
  ipcMain.handle(C.systemsMovePath, (_e, id: unknown, rel: unknown, to: unknown) => change(id, (sys) => sys.movePath(str(rel), str(to))));
  ipcMain.handle(C.systemsBinPath, (_e, id: unknown, rel: unknown) => change(id, (sys) => sys.binPath(str(rel))));
  ipcMain.handle(C.systemsUnbinPath, (_e, id: unknown, binned: unknown, to: unknown) => change(id, (sys) => sys.unbinPath(str(binned), str(to))));
  ipcMain.handle(C.systemsOpenInObsidian, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return false;
    /* only when something on this computer answers obsidian:// links */
    if (!app.getApplicationNameForProtocol('obsidian://')) return false;
    try {
      void shell.openExternal('obsidian://open?path=' + encodeURIComponent(sys.full(str(rel))));
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle(C.systemsRevealPath, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return false;
    try {
      const file = sys.full(str(rel));
      if (!fs.existsSync(file)) return false;
      shell.showItemInFolder(file);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle(C.systemsFileUrl, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return null;
    try {
      const file = sys.full(str(rel));
      if (!fs.statSync(file).isFile()) return null;
      s.media.allow(file); /* a file in this vault's Systems folder, picked in the tree */
      return 'http://127.0.0.1:' + s.port() + '/media?p=' + Buffer.from(file, 'utf8').toString('base64url');
    } catch {
      return null;
    }
  });
  ipcMain.handle(C.systemsReadPage, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { error: 'That vault’s folder isn’t there.' };
    try {
      return sys.readPage(str(rel));
    } catch (err) {
      return { error: failed(err) };
    }
  });
  ipcMain.handle(C.systemsLock, (_e, id: unknown, rel: unknown, force: unknown, who: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { ok: false, reason: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { ok: false, reason: 'This vault is read-only for you.' };
    try {
      const r = sys.lock(str(rel), str(who).slice(0, 80) || 'Another coach', SESSION, force === true);
      if (r.ok) heldLocks.set(str(id) + '|' + str(rel), sys);
      return r.ok ? r : { ok: false, holder: { who: r.holder.who, since: r.holder.since, refreshed: r.holder.refreshed } };
    } catch (err) {
      return { ok: false, reason: failed(err) };
    }
  });
  ipcMain.handle(C.systemsUnlock, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    heldLocks.delete(str(id) + '|' + str(rel));
    if (!sys) return false;
    try {
      return sys.unlock(str(rel), SESSION);
    } catch {
      return false;
    }
  });
  /* locks still held when the app closes are let go, so nobody waits two minutes */
  app.on('before-quit', () => {
    for (const [k, sys] of heldLocks) {
      try {
        sys.unlock(k.split('|').slice(1).join('|'), SESSION);
      } catch {
        /* the folder may have gone; the lock goes stale on its own */
      }
    }
    heldLocks.clear();
  });

  ipcMain.handle(C.systemsWritePage, (_e, id: unknown, rel: unknown, text: unknown, base: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { ok: false, reason: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { ok: false, reason: 'This vault is read-only for you.' };
    try {
      return sys.writePage(str(rel), str(text), str(base), SESSION);
    } catch (err) {
      return { ok: false, reason: failed(err) };
    }
  });
  ipcMain.handle(C.systemsEmbeds, (_e, id: unknown, names: unknown) => {
    const sys = systemsOf(id);
    const out: Record<string, EmbedInfo> = {};
    if (!sys || !Array.isArray(names)) return out;
    const files = sys.allFiles();
    for (const n of names.map(str).slice(0, 200)) {
      const rel = sys.resolveFile(n, files);
      if (!rel) {
        out[n] = { kind: 'missing' };
        continue;
      }
      const kind = embedKind(rel);
      try {
        if (kind === 'page') out[n] = { kind, path: rel, text: fs.readFileSync(sys.full(rel), 'utf8').slice(0, 200_000) };
        else {
          const file = sys.full(rel);
          s.media.allow(file); /* a file the page names, inside this vault's Systems folder */
          out[n] = { kind, path: rel, url: 'http://127.0.0.1:' + s.port() + '/media?p=' + Buffer.from(file, 'utf8').toString('base64url') };
        }
      } catch {
        out[n] = { kind: 'missing' };
      }
    }
    return out;
  });
  ipcMain.handle(C.systemsResolve, (_e, id: unknown, name: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return null;
    try {
      return sys.resolveFile(str(name));
    } catch {
      return null;
    }
  });
  ipcMain.handle(C.systemsBacklinks, (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { pages: [], maps: [] };
    try {
      return sys.backlinks(str(rel));
    } catch {
      return { pages: [], maps: [] };
    }
  });
  ipcMain.handle(C.systemsAddAttachment, async (_e, id: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { error: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { error: 'This vault is read-only for you.' };
    const file = await pick(s.window(), {
      title: 'Choose a picture or clip',
      properties: ['openFile'],
      filters: [
        { name: 'Pictures and clips', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'mp4', 'webm', 'mov', 'm4v'] },
        { name: 'All files', extensions: ['*'] }
      ]
    });
    if (!file) return null;
    if (overlaps(file, sys.root) && path.resolve(file).startsWith(path.resolve(sys.root) + path.sep)) {
      /* already in the folder: embed it by name, no copy */
      return { name: path.basename(file) };
    }
    try {
      return { name: sys.addAttachment(file) };
    } catch (err) {
      return { error: failed(err) };
    }
  });

  ipcMain.handle(C.systemsGraph, (_e, id: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { nodes: [], links: [] };
    try {
      return sys.graph().catch(() => ({ nodes: [], links: [] }));
    } catch {
      return { nodes: [], links: [] };
    }
  });
  ipcMain.handle(C.systemsCopyMap, (_e, fromId: unknown, rel: unknown, toId: unknown) => {
    const from = systemsOf(fromId);
    const to = systemsOf(toId);
    const fromVault = s.vaults.byId(str(fromId));
    if (!from || !to || !fromVault) return { error: 'One of those vaults isn’t there.' };
    if (!to.writable()) return { error: 'That vault is read-only for you, so the copy can’t go there.' };
    try {
      return copyMapTo(from, str(rel), to, { vault: fromVault.id, vaultName: fromVault.name });
    } catch (err) {
      return { error: failed(err) };
    }
  });
  ipcMain.handle(C.systemsExportPhone, async (_e, id: unknown, rel: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { error: 'That vault’s folder isn’t there.' };
    const name = path.basename(str(rel)).replace(/\.canvas$/i, '');
    const file = await saveTo(s.window(), {
      title: 'Save the map for a phone',
      defaultPath: path.join(app.getPath('documents'), name + '.html'),
      filters: [{ name: 'Web page', extensions: ['html'] }]
    });
    if (!file) return null;
    try {
      const r = writePhoneExport(sys, str(rel), file);
      return { file, pages: r.pages, pictures: r.pictures, leftOut: r.leftOut };
    } catch (err) {
      return { error: failed(err) };
    }
  });

  ipcMain.handle(C.recapDir, () => (fs.existsSync(recapToolDir()) ? recapToolDir() : null));
  ipcMain.handle(C.recapPick, () => pick(s.window(), { title: 'Choose the Recap Tool’s folder, or one recap', properties: ['openDirectory'] }));
  ipcMain.handle(C.recapList, (_e, dir: unknown) => {
    const d = str(dir);
    if (!d || !fs.existsSync(d)) return [];
    /* one recap folder chosen on its own lists just that one */
    if (fs.existsSync(path.join(d, 'recap.json'))) return listRecaps(path.dirname(d)).filter((r) => path.resolve(r.folder) === path.resolve(d));
    return listRecaps(d);
  });
  ipcMain.handle(C.recapImport, (_e, id: unknown, folders: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return { error: 'That vault’s folder isn’t there.' };
    if (!sys.writable()) return { error: 'This vault is read-only for you.' };
    const list = Array.isArray(folders) ? folders.map(str).filter(Boolean) : [];
    for (const f of list) if (overlaps(f, sys.root)) return { error: 'The Recap Tool folder and the vault overlap. Choose folders that are apart.' };
    return list.map((f) => {
      try {
        return importRecap(f, sys);
      } catch (err) {
        return { folder: f, title: path.basename(f), outcome: 'failed', pagesMade: 0, pagesUsed: 0, pictures: 0, reason: failed(err) };
      }
    });
  });

  ipcMain.handle(C.systemsReveal, (_e, id: unknown) => {
    const sys = systemsOf(id);
    if (!sys) return false;
    try {
      fs.mkdirSync(sys.root, { recursive: true });
    } catch {
      /* a read-only vault: open the vault itself instead */
    }
    void shell.openPath(fs.existsSync(sys.root) ? sys.root : path.dirname(sys.root));
    return true;
  });

  /* ---------- saving and opening files ---------- */
  ipcMain.handle(C.fileSaveText, async (_e, name: unknown, text: unknown, kind: unknown) => {
    const md = kind === 'md';
    const file = await saveTo(s.window(), {
      title: 'Save',
      defaultPath: path.join(app.getPath('documents'), safeFileName(str(name), 'notes') + (md ? '.md' : '.json')),
      filters: [md ? { name: 'Markdown', extensions: ['md'] } : { name: 'JSON', extensions: ['json'] }]
    });
    if (!file) return null;
    fs.writeFileSync(file, str(text), 'utf8');
    return file;
  });

  ipcMain.handle(C.fileSaveImage, async (_e, name: unknown, dataUrl: unknown) => {
    const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(str(dataUrl));
    if (!m) return null;
    const ext = m[1] === 'png' ? 'png' : 'jpg';
    const file = await saveTo(s.window(), {
      title: 'Save the drawing',
      defaultPath: path.join(app.getPath('pictures'), safeFileName(str(name), 'note') + '.' + ext),
      filters: [{ name: ext === 'png' ? 'PNG image' : 'JPEG image', extensions: [ext] }]
    });
    if (!file) return null;
    fs.writeFileSync(file, Buffer.from(m[2]!, 'base64'));
    return file;
  });

  ipcMain.handle(C.fileOpenText, async () => {
    const file = await pick(s.window(), {
      title: 'Choose a backup file',
      properties: ['openFile'],
      filters: [
        { name: 'Backup', extensions: ['json'] },
        { name: 'All files', extensions: ['*'] }
      ]
    });
    if (!file) return null;
    if (fs.statSync(file).size > OPEN_TEXT_MAX) return null;
    return { name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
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

  registerEditor(
    s,
    (file) => describeVideo(s, file),
    (title) => pick(s.window(), { title, properties: ['openDirectory', 'createDirectory'] })
  );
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
