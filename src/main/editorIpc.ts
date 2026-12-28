/*
 * The Video editor's end of the bridge: downloading a YouTube video and cutting clips,
 * with the programs the app ships (see video/tools.ts).
 *
 * Only a video the window has already opened (a file the user picked, or a session's
 * file it checked) may be cut, and a clip is only ever written as a new file: in the
 * vault's Clips folder, in the Systems folder's Attachments (so a page can embed it), or
 * in a folder the user chose.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { app, ipcMain, shell } from 'electron';
import { Channels as C, type CutAnswer, type CutRequest, type EditorProgress, type ListedVideo, type VideoFile } from '@shared/api';
import { Systems } from './systems.ts';
import { createCutter, safeClipName } from './video/clipExport.ts';
import { Tools } from './video/tools.ts';
import { createDownloader } from './video/ytdl.ts';
import type { Services } from './ipc.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi)$/i;
const MOST = 500;

/* the videos directly in a folder (or one level down), newest first; never a half-written .part */
function videosIn(dir: string, depth: number): { file: string; modified: number }[] {
  const out: { file: string; modified: number }[] = [];
  const walk = (d: string, left: number): void => {
    let names: fs.Dirent[];
    try {
      names = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of names) {
      if (out.length >= MOST) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (left > 0 && !e.name.startsWith('.')) walk(p, left - 1);
      } else if (e.isFile() && VIDEO.test(e.name)) {
        try {
          out.push({ file: p, modified: fs.statSync(p).mtimeMs });
        } catch {
          /* gone while listing */
        }
      }
    }
  };
  walk(dir, depth);
  return out.sort((a, b) => b.modified - a.modified);
}
const PREFS_KEY = 'vnotes:prefs';

/*
 * App tests never reach the network: a build run from source may be handed a stand-in for
 * yt-dlp (MAT_NOTES_TEST_YTDLP, a script run by Electron as Node) and a folder to use as
 * the computer's Videos folder (MAT_NOTES_TEST_VIDEOS). A packaged app ignores both.
 */
const testYtdlp = !app.isPackaged && process.env.MAT_NOTES_TEST_YTDLP ? process.env.MAT_NOTES_TEST_YTDLP : null;
const testVideos = !app.isPackaged && process.env.MAT_NOTES_TEST_VIDEOS ? process.env.MAT_NOTES_TEST_VIDEOS : null;

/* a run from source starts in out/main; the project is the folder with package.json */
function projectRoot(from: string): string {
  for (let d = path.resolve(from); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'package.json')) && fs.existsSync(path.join(d, 'build'))) return d;
    if (path.dirname(d) === d) return from;
  }
}

export function registerEditor(s: Services, describeVideo: (file: string) => VideoFile | null, pick: (title: string) => Promise<string | null>): void {
  const tools = new Tools({
    userData: app.getPath('userData'),
    resources: app.isPackaged ? process.resourcesPath : null,
    packaged: app.isPackaged,
    project: app.isPackaged ? null : projectRoot(app.getAppPath()),
    fixed: testYtdlp ? { 'yt-dlp': { exe: process.execPath, args: [testYtdlp], env: { ELECTRON_RUN_AS_NODE: '1' } } } : null
  });
  void tools.reconcile().catch(() => false);

  const send = (p: EditorProgress): void => {
    const w = s.window();
    if (w && !w.isDestroyed()) w.webContents.send(C.editorProgress, p);
  };
  const downloader = createDownloader({
    tools,
    onProgress: (p) => send({ kind: 'download', id: p.id, phase: p.phase, percent: p.percent ?? null, speed: p.speed ?? null, eta: p.eta ?? null })
  });
  const cutter = createCutter({ tools, onProgress: (p) => send({ kind: 'cut', id: p.id, phase: p.phase, percent: p.percent }) });
  /* jobs under way, so quitting can wait for them to stop */
  const running = new Set<Promise<unknown>>();
  const track = <T,>(p: Promise<T>): Promise<T> => {
    running.add(p);
    void p.finally(() => running.delete(p)).catch(() => undefined);
    return p;
  };
  /* files this run saved, which Explorer may be asked to show */
  const made = new Set<string>();

  const defaultDir = (): string => testVideos ?? path.join(app.getPath('videos'), 'Mat Notes');

  /*
   * The folders a download or a clip may be written to: the default one, one the user
   * picked in this run's folder dialog, or one saved in the preferences when the app
   * started (picked in an earlier run). The window can't name any other folder.
   */
  const chosen = new Set<string>();
  const fold = (d: string): string => path.resolve(d).toLowerCase();
  try {
    const prefs: unknown = JSON.parse(String(s.store.get(PREFS_KEY) ?? '{}'));
    if (prefs && typeof prefs === 'object')
      for (const k of ['downloadDir', 'clipFolder']) {
        const d = (prefs as Record<string, unknown>)[k];
        if (typeof d === 'string' && d && path.isAbsolute(d)) chosen.add(fold(d));
      }
  } catch {
    /* unreadable preferences: only the default and newly picked folders */
  }
  const allowedFolder = (d: string): boolean => !!d && path.isAbsolute(d) && (chosen.has(fold(d)) || fold(d) === fold(defaultDir()));

  ipcMain.handle(C.editorStatus, () => tools.status());
  ipcMain.handle(C.editorUpdate, () => tools.updateYtdlp());
  ipcMain.handle(C.editorProbe, (_e, link: unknown) => downloader.probe(str(link)));
  ipcMain.handle(C.editorDefaultDir, () => defaultDir());
  ipcMain.handle(C.editorPickFolder, async (_e, title: unknown) => {
    const d = await pick(str(title) || 'Choose a folder');
    if (d) chosen.add(fold(d));
    return d;
  });
  ipcMain.handle(C.editorCancelDownload, () => {
    downloader.cancel();
    return true;
  });
  ipcMain.handle(C.editorCancelCut, () => {
    cutter.cancel();
    return true;
  });

  ipcMain.handle(C.editorDownload, async (_e, link: unknown, height: unknown, dir: unknown, expected: unknown) => {
    const folder = str(dir) || defaultDir();
    if (!allowedFolder(folder)) return { ok: false, error: { code: 'folder', message: 'Choose the folder to save downloads into again.' } };
    s.log.crumb('download started (' + (Number(height) || 1080) + 'p)');
    const r = await track(downloader.start(str(link), { dir: folder, height: Number(height) || 1080, expectedBytes: Number(expected) || 0 }));
    if (!r.ok) {
      if (r.error.code !== 'cancelled') s.log.error('Download failed: ' + r.error.code + ', ' + r.error.message, r.error.detail ?? '');
      return r;
    }
    const video = describeVideo(r.path);
    if (!video) return { ok: false, error: { code: 'failed', message: 'The download finished but the file could not be opened.' } };
    made.add(path.resolve(r.path));
    return { ok: true, video };
  });

  ipcMain.handle(C.editorCut, async (_e, raw: unknown): Promise<CutAnswer> => {
    const q = (raw ?? {}) as Partial<CutRequest>;
    const fail = (code: string, message: string): CutAnswer => ({ ok: false, error: { code, message } });
    const src = str(q.src);
    if (!src || !s.media.isAllowed(src)) return fail('source', 'Open the session’s video first.');
    const v = s.vaults.byId(str(q.vaultId));
    let outDir: string;
    let taken: ((f: string) => boolean) | undefined;
    let name = str(q.name);
    if (q.place === 'folder') {
      outDir = str(q.folder);
      if (!outDir || !path.isAbsolute(outDir)) return fail('folder', 'Choose a folder to save clips into.');
      if (!allowedFolder(outDir)) return fail('folder', 'Choose the folder to save clips into again.');
    } else {
      if (!v || !s.vaults.available(v)) return fail('folder', 'That vault’s folder isn’t there.');
      if (q.place === 'systems') {
        const sys = new Systems(v.path);
        if (!sys.writable()) return fail('denied', 'This vault is read-only for you.');
        outDir = path.join(sys.root, 'Attachments');
        /* ![[name]] finds a file anywhere in the folder, so a name may be used only once */
        const names = new Set(sys.allFiles().map((f) => f.slice(f.lastIndexOf('/') + 1).toLowerCase()));
        taken = (f) => names.has(path.basename(f).toLowerCase());
        name = name.replace(/[#^[\]|]/g, ' ');
      } else {
        outDir = path.join(v.path, 'Clips', safeClipName(q.sessionName, 'Session'));
      }
    }
    const r = await track(cutter.cut({
      id: str(q.id),
      src,
      start: Number(q.start),
      end: Number(q.end),
      name,
      outDir,
      rotation: Number(q.rotation) || 0,
      edit: q.edit ?? null,
      taken
    }));
    if (!r.ok) {
      if (r.error.code !== 'cancelled') s.log.error('A clip could not be cut: ' + r.error.code + ', ' + r.error.message, r.error.detail ?? '');
      return r;
    }
    made.add(path.resolve(r.path));
    return q.place === 'systems' ? { ...r, embed: '![[' + path.basename(r.path) + ']]' } : r;
  });

  /*
   * What the Clips page lists: only the app's own folders (the downloads folder, a clip
   * folder the user chose, and each vault's Clips and Attachments), never anywhere else.
   */
  ipcMain.handle(C.editorList, () => {
    let prefs: Record<string, unknown> = {};
    try {
      const p: unknown = JSON.parse(String(s.store.get(PREFS_KEY) ?? '{}'));
      if (p && typeof p === 'object') prefs = p as Record<string, unknown>;
    } catch {
      /* unreadable preferences: the default folder only */
    }
    const listed = (found: { file: string; modified: number }[], group: (f: string) => string): ListedVideo[] => {
      const out: ListedVideo[] = [];
      for (const f of found) {
        const v = describeVideo(f.file);
        if (!v) continue;
        made.add(path.resolve(f.file));
        out.push({ ...v, modified: f.modified, group: group(f.file) });
      }
      return out;
    };
    const dl = str(prefs.downloadDir);
    const downloads = listed(videosIn(dl && allowedFolder(dl) ? dl : defaultDir(), 0), () => 'Downloads');
    const clips: ListedVideo[] = [];
    const seen = new Set<string>();
    const add = (vs: ListedVideo[]): void => {
      for (const v of vs) if (!seen.has(fold(v.path))) (seen.add(fold(v.path)), clips.push(v));
    };
    for (const info of s.vaults.list()) {
      const v = s.vaults.byId(info.id);
      if (!v || !s.vaults.available(v)) continue;
      const own = path.join(v.path, 'Clips');
      add(listed(videosIn(own, 1), (f) => info.name + ' · ' + (path.dirname(f) === own ? 'Clips' : path.basename(path.dirname(f)))));
      const attachments = path.join(new Systems(v.path).root, 'Attachments');
      add(listed(videosIn(attachments, 0), () => info.name + ' · pages’ attachments'));
    }
    const cf = str(prefs.clipFolder);
    if (cf && allowedFolder(cf)) add(listed(videosIn(cf, 0), () => path.basename(cf)));
    clips.sort((a, b) => b.modified - a.modified);
    return { downloads, clips: clips.slice(0, MOST) };
  });

  /* only a video this run saved or listed (made) is renamed or binned, never anything else */
  ipcMain.handle(C.editorRename, (_e, file: unknown, name: unknown) => {
    const from = path.resolve(str(file));
    const wanted = str(name).trim();
    if (!made.has(from) || !fs.existsSync(from)) return { ok: false, reason: 'That video isn’t there any more.' };
    if (!wanted || /[\\/:*?"<>|]/.test(wanted) || wanted.startsWith('.') || /[. ]$/.test(wanted)) return { ok: false, reason: 'A name can’t hold \\ / : * ? " < > | or start with a dot.' };
    const ext = path.extname(from);
    const to = path.join(path.dirname(from), wanted.toLowerCase().endsWith(ext.toLowerCase()) ? wanted : wanted + ext);
    if (to === from) return { ok: true, video: describeVideo(from) };
    if (fs.existsSync(to) && to.toLowerCase() !== from.toLowerCase()) return { ok: false, reason: 'There is already a video called “' + path.basename(to) + '” there.' };
    try {
      fs.renameSync(from, to);
    } catch (err) {
      return { ok: false, reason: String((err as Error).message || err) };
    }
    made.delete(from);
    made.add(path.resolve(to));
    const video = describeVideo(to);
    return video ? { ok: true, video } : { ok: false, reason: 'Renamed, but the file could not be opened.' };
  });
  ipcMain.handle(C.editorBin, async (_e, file: unknown) => {
    const f = path.resolve(str(file));
    if (!made.has(f) || !fs.existsSync(f)) return { ok: false, reason: 'That video isn’t there any more.' };
    try {
      await shell.trashItem(f);
      made.delete(f);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: 'It couldn’t go in the Recycle Bin: ' + String((err as Error).message || err) };
    }
  });

  ipcMain.handle(C.editorReveal, (_e, file: unknown) => {
    const f = path.resolve(str(file));
    if (!made.has(f) || !fs.existsSync(f)) return false;
    shell.showItemInFolder(f);
    return true;
  });

  /*
   * Quitting mid-job: stop the job and let it tidy away its half-written .part (in a shared
   * vault it would sync to every coach), then quit. Never waits more than a few seconds.
   */
  let quitting = false;
  app.on('before-quit', (e) => {
    if (!running.size || quitting) return;
    quitting = true;
    e.preventDefault();
    downloader.cancel();
    cutter.cancel();
    void Promise.race([Promise.allSettled([...running]), new Promise((r) => setTimeout(r, 5000))]).then(() => app.quit());
  });
}

