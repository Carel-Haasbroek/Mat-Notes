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
import { Channels as C, type CutAnswer, type CutRequest, type EditorProgress, type VideoFile } from '@shared/api';
import { Systems } from './systems.ts';
import { createCutter, safeClipName } from './video/clipExport.ts';
import { Tools } from './video/tools.ts';
import { createDownloader } from './video/ytdl.ts';
import type { Services } from './ipc.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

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
  /* files this run saved, which Explorer may be asked to show */
  const made = new Set<string>();

  const defaultDir = (): string => testVideos ?? path.join(app.getPath('videos'), 'Mat Notes');

  ipcMain.handle(C.editorStatus, () => tools.status());
  ipcMain.handle(C.editorUpdate, () => tools.updateYtdlp());
  ipcMain.handle(C.editorProbe, (_e, link: unknown) => downloader.probe(str(link)));
  ipcMain.handle(C.editorDefaultDir, () => defaultDir());
  ipcMain.handle(C.editorPickFolder, (_e, title: unknown) => pick(str(title) || 'Choose a folder'));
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
    const r = await downloader.start(str(link), { dir: folder, height: Number(height) || 1080, expectedBytes: Number(expected) || 0 });
    if (!r.ok) return r;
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
    const r = await cutter.cut({
      id: str(q.id),
      src,
      start: Number(q.start),
      end: Number(q.end),
      name,
      outDir,
      rotation: Number(q.rotation) || 0,
      edit: q.edit ?? null,
      taken
    });
    if (!r.ok) return r;
    made.add(path.resolve(r.path));
    return q.place === 'systems' ? { ...r, embed: '![[' + path.basename(r.path) + ']]' } : r;
  });

  ipcMain.handle(C.editorReveal, (_e, file: unknown) => {
    const f = path.resolve(str(file));
    if (!made.has(f) || !fs.existsSync(f)) return false;
    shell.showItemInFolder(f);
    return true;
  });

  app.on('before-quit', () => {
    downloader.cancel();
    cutter.cancel();
  });
}

