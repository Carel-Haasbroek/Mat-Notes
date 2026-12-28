/*
 * A vault's Systems folder: its maps (.canvas) and pages (.md). The folder is an
 * Obsidian vault in its own right, so everything here is a plain file Obsidian can open,
 * and folders whose names start with a dot (.obsidian, .obsidian-joe, .trash) are
 * Obsidian's or Drive's, never listed or touched.
 *
 * Nothing here overwrites a file it hasn't read: creating a map or page that is already
 * there uses the one that is there, and saving a map checks that the file is still the
 * one that was opened, so a change from Obsidian, Drive or another coach is never lost
 * under an older copy.
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { pagesOnMap, parseCanvas, serializeCanvas, emptyCanvas } from '../shared/canvas.ts';
import { MAPS_DIR, NEW_PAGE_TEXT, PAGES_DIR, cleanTitle, linksIn, mapPath, pagePath, pageResolver, resolvePage, sameTitle, titleOf, titleProblem } from '../shared/pages.ts';
import type { Binned, FileChange, GraphData, SystemsFile, SystemsListing, MapRead, SaveResult } from '../shared/api.ts';
import { pooled, walk } from './pool.ts';
import { writableDir } from './storage/vaults.ts';

/** Obsidian's own bin, at the top of the vault; the lists skip it as a dot-folder */
export const BIN_DIR = '.trash';

/* a name for a file or folder: what Windows allows, not hidden, not a path */
function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Give it a name.';
  if (/[\\/:*?"<>|]/.test(n) || /[\u0000-\u001f]/.test(n)) return 'A name can’t hold \\ / : * ? " < > or |.';
  if (n.startsWith('.')) return 'A name can’t start with a dot: Obsidian would hide it.';
  if (/[. ]$/.test(n)) return 'A name can’t end with a dot or a space.';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) return '“' + n + '” is a name Windows keeps for itself.';
  if (n.length > 120) return 'That name is too long.';
  return null;
}

const byTitle = (a: SystemsFile, b: SystemsFile) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.path.localeCompare(b.path);

export const SYSTEMS_DIR = 'Systems';

/* a lock not refreshed for this long is treated as left behind by a closed or crashed app */
export const LOCK_STALE_MS = 2 * 60 * 1000;

export interface LockInfo {
  /** the coach's name, as their notes are signed */
  who: string;
  /** one run of the app: tells this window's own lock from the same coach's on another PC */
  session: string;
  since: number;
  refreshed: number;
}

export type LockResult = { ok: true } | { ok: false; holder: LockInfo };

/* the version of a file's text: a save names the version it replaces */
export const versionOf = (text: string) => createHash('sha1').update(text, 'utf8').digest('hex');

/* write beside, then rename over: a crash leaves the old file or the new, never half */
function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = file + '.' + process.pid + '.part';
  fs.writeFileSync(part, text, 'utf8');
  fs.renameSync(part, file);
}

export class Systems {
  readonly root: string;
  constructor(vaultDir: string) {
    this.root = path.join(vaultDir, SYSTEMS_DIR);
  }

  /** A path from the window, as an absolute path inside the folder; throws if it leaves it. */
  full(rel: string): string {
    const clean = rel.replace(/\\/g, '/');
    if (!clean || clean.split('/').some((p) => p === '..' || p === '' || p.startsWith('.'))) throw new Error('not a path in the Systems folder: ' + rel);
    const full = path.resolve(this.root, clean);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('not a path in the Systems folder: ' + rel);
    return full;
  }

  /** Whether this coach can save here: the Systems folder, or the vault while it has none. */
  writable(): boolean {
    const dir = fs.existsSync(this.root) ? this.root : path.dirname(this.root);
    return fs.existsSync(dir) && writableDir(dir);
  }

  /** The listing from one walk's results: maps, pages, everything else, and folders. */
  private listingOf(found: { rel: string; modified: number }[], folders: string[]): SystemsListing {
    const maps: SystemsFile[] = [];
    const pages: SystemsFile[] = [];
    const files: SystemsFile[] = [];
    for (const f of found) {
      if (/\.canvas$/i.test(f.rel)) maps.push({ path: f.rel, title: titleOf(f.rel), modified: f.modified });
      else if (/\.md$/i.test(f.rel)) pages.push({ path: f.rel, title: titleOf(f.rel), modified: f.modified });
      else files.push({ path: f.rel, title: f.rel.slice(f.rel.lastIndexOf('/') + 1), modified: f.modified });
    }
    return {
      exists: fs.existsSync(this.root),
      writable: this.writable(),
      maps: maps.sort(byTitle),
      pages: pages.sort(byTitle),
      files: files.sort(byTitle),
      folders: folders.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    };
  }

  /** The same listing, read a dozen folders and files at a time (quicker on Drive). */
  async listAsync(): Promise<SystemsListing> {
    const { dirs, files } = await walk(this.root);
    return this.listingOf(files, dirs);
  }

  list(): SystemsListing {
    const found: { rel: string; modified: number }[] = [];
    const folders: string[] = [];
    const walk = (dir: string, rel: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          folders.push(r);
          walk(full, r);
        } else if (e.isFile() && !/\.part$/i.test(e.name)) {
          let modified = 0;
          try {
            modified = fs.statSync(full).mtimeMs;
          } catch {
            /* gone between the listing and the look */
          }
          found.push({ rel: r, modified });
        }
      }
    };
    walk(this.root, '');
    return this.listingOf(found, folders);
  }

  /*
   * One editor at a time, for a map or a page: a small hidden file beside it
   * (".Side control.canvas.lock"), which Obsidian and the lists skip as a dot-file.
   * Taking it fails while someone else's is fresh, unless `force` (the "take over"
   * button, after a warning). Taking it again with the same session refreshes it.
   */
  lockFile(rel: string): string {
    const full = this.full(rel);
    return path.join(path.dirname(full), '.' + path.basename(full) + '.lock');
  }

  lockHolder(rel: string, now = Date.now()): LockInfo | null {
    try {
      const info = JSON.parse(fs.readFileSync(this.lockFile(rel), 'utf8')) as LockInfo;
      if (typeof info.session !== 'string' || typeof info.refreshed !== 'number') return null;
      return now - info.refreshed > LOCK_STALE_MS ? null : info;
    } catch {
      return null;
    }
  }

  lock(rel: string, who: string, session: string, force = false, now = Date.now()): LockResult {
    const held = this.lockHolder(rel, now);
    if (held && held.session !== session && !force) return { ok: false, holder: held };
    const since = held && held.session === session ? held.since : now;
    writeAtomic(this.lockFile(rel), JSON.stringify({ who, session, since, refreshed: now }));
    return { ok: true };
  }

  /** Lets go of a lock, only if it is this session's. */
  unlock(rel: string, session: string): boolean {
    const file = this.lockFile(rel);
    try {
      const info = JSON.parse(fs.readFileSync(file, 'utf8')) as LockInfo;
      if (info.session !== session) return false;
      fs.unlinkSync(file);
      return true;
    } catch {
      return false;
    }
  }

  readMap(rel: string): MapRead {
    if (!/\.canvas$/i.test(rel)) throw new Error('not a map: ' + rel);
    const text = fs.readFileSync(this.full(rel), 'utf8');
    const { canvas, problems } = parseCanvas(text);
    return { path: rel, title: titleOf(rel), canvas, problems, version: versionOf(text) };
  }

  /**
   * Saves a map over the version that was opened. If the file has changed since (in
   * Obsidian, by Drive, by another coach), nothing is written and the answer says so.
   */
  writeMap(rel: string, canvasText: string, baseVersion: string, session?: string): SaveResult {
    if (!/\.canvas$/i.test(rel)) throw new Error('not a map: ' + rel);
    const file = this.full(rel);
    /* someone took over editing: this window's edits no longer go in */
    if (session) {
      const held = this.lockHolder(rel);
      if (held && held.session !== session) return { ok: false, reason: 'locked' };
    }
    let now: string | null = null;
    try {
      now = fs.readFileSync(file, 'utf8');
    } catch {
      /* not there: it was moved or deleted while open */
    }
    if (now === null) return { ok: false, reason: 'gone' };
    if (versionOf(now) !== baseVersion) return { ok: false, reason: 'changed' };
    /* only a canvas is ever written: the text has to read back as one */
    const text = serializeCanvas(parseCanvas(canvasText).canvas);
    writeAtomic(file, text);
    return { ok: true, version: versionOf(text) };
  }

  /** A new, empty map in Maps/. An existing map of that name is never replaced. */
  createMap(name: string): { ok: true; path: string } | { ok: false; reason: string } {
    const problem = titleProblem(name);
    if (problem) return { ok: false, reason: problem };
    const rel = mapPath(name);
    const taken = this.list().maps.find((m) => sameTitle(m.path, rel));
    if (taken) return { ok: false, reason: 'There is already a map called “' + taken.title + '”.' };
    const file = this.full(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    /* 'wx' fails rather than replacing, should a file appear between the check and now */
    try {
      fs.writeFileSync(file, serializeCanvas(emptyCanvas()), { encoding: 'utf8', flag: 'wx' });
    } catch {
      return { ok: false, reason: 'There is already a map called “' + cleanTitle(name) + '”.' };
    }
    return { ok: true, path: rel };
  }

  /**
   * The page for a title: the existing one if the vault has a page of that name anywhere
   * (as Obsidian resolves [[Kimura]]), else a new, empty one in Pages/.
   */
  ensurePage(title: string, folder = ''): { ok: true; path: string; created: boolean } | { ok: false; reason: string } {
    const problem = titleProblem(title);
    if (problem) return { ok: false, reason: problem };
    const existing = resolvePage(cleanTitle(title), this.list().pages.map((p) => p.path));
    if (existing) return { ok: true, path: existing, created: false };
    if (folder) this.full(folder); /* a folder inside this one, or it throws */
    const rel = folder ? folder + '/' + cleanTitle(title) + '.md' : pagePath(title);
    const file = this.full(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      fs.writeFileSync(file, NEW_PAGE_TEXT, { encoding: 'utf8', flag: 'wx' });
    } catch {
      return { ok: true, path: rel, created: false };
    }
    return { ok: true, path: rel, created: true };
  }

  readPage(rel: string): { path: string; title: string; text: string; version: string } {
    if (!/\.md$/i.test(rel)) throw new Error('not a page: ' + rel);
    const text = fs.readFileSync(this.full(rel), 'utf8');
    return { path: rel, title: titleOf(rel), text, version: versionOf(text) };
  }

  /** Saves a page, only over the version it was read as, and only while this session holds its lock. */
  writePage(rel: string, text: string, baseVersion: string, session?: string): SaveResult {
    if (!/\.md$/i.test(rel)) throw new Error('not a page: ' + rel);
    const file = this.full(rel);
    if (session) {
      const held = this.lockHolder(rel);
      if (held && held.session !== session) return { ok: false, reason: 'locked' };
    }
    let current: string;
    try {
      current = fs.readFileSync(file, 'utf8');
    } catch {
      return { ok: false, reason: 'gone' };
    }
    if (versionOf(current) !== baseVersion) return { ok: false, reason: 'changed' };
    writeAtomic(file, text);
    return { ok: true, version: versionOf(text) };
  }

  /** Every file in the folder (not dot-files), as paths with forward slashes. */
  allFiles(): string[] {
    const out: string[] = [];
    const walk = (dir: string, rel: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.') || /\.part$/i.test(e.name)) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r);
        else out.push(r);
      }
    };
    walk(this.root, '');
    return out;
  }

  /**
   * The file an embed or link names, as Obsidian finds it: a path if it gives one, else
   * the file of that name anywhere, nearest the top first. A name without an extension
   * means a page.
   */
  resolveFile(name: string, files = this.allFiles()): string | null {
    const target = name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!target) return null;
    const find = (wanted: string): string | null => {
      const lower = wanted.toLowerCase();
      if (wanted.includes('/')) return files.find((f) => f.toLowerCase() === lower) ?? null;
      const hits = files.filter((f) => f.slice(f.lastIndexOf('/') + 1).toLowerCase() === lower);
      hits.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
      return hits[0] ?? null;
    };
    /*
     * The name as written if a file has it (grip.png, Side control.canvas), else a page of
     * that name: "Level 1.1" and "Armbar 2.0" are pages, not files with odd extensions.
     */
    if (/\.md$/i.test(target)) return find(target);
    return find(target) ?? find(target + '.md');
  }

  /** The pages that link to a page, and the maps it is on. */
  backlinks(rel: string): { pages: SystemsFile[]; maps: SystemsFile[] } {
    const listing = this.list();
    const resolve = pageResolver(listing.pages.map((p) => p.path));
    const pages = listing.pages.filter((p) => {
      if (p.path === rel) return false;
      try {
        const text = fs.readFileSync(this.full(p.path), 'utf8');
        return linksIn(text).some((t) => resolve(t) === rel);
      } catch {
        return false;
      }
    });
    const maps = listing.maps.filter((m) => {
      try {
        return pagesOnMap(parseCanvas(fs.readFileSync(this.full(m.path), 'utf8')).canvas).includes(rel);
      } catch {
        return false;
      }
    });
    return { pages, maps };
  }

  /**
   * Every page and map and how they link, for the graph: page → page for each [[link]]
   * (to a title with no page yet, a "missing" node), and map → each page on it.
   */
  async graph(): Promise<GraphData> {
    const listing = await this.listAsync();
    const resolve = pageResolver(listing.pages.map((p) => p.path));
    const nodes: GraphData['nodes'] = listing.pages.map((p) => ({ id: p.path, title: p.title, kind: 'page' as const }));
    const links: GraphData['links'] = [];
    const missing = new Map<string, string>();
    const seen = new Set<string>();
    const add = (from: string, to: string) => {
      const k = from + '\u0000' + to;
      if (from === to || seen.has(k)) return;
      seen.add(k);
      links.push({ from, to });
    };
    /* the reads overlap, a dozen at a time; the links are added in the listing's order */
    const read = (rel: string): Promise<string | null> => fs.promises.readFile(this.full(rel), 'utf8').catch(() => null);
    const pageTexts = await pooled(listing.pages, (p) => read(p.path));
    listing.pages.forEach((p, i) => {
      const text = pageTexts[i];
      if (text === null || text === undefined) return;
      for (const t of linksIn(text)) {
        if (/\.(png|jpe?g|gif|webp|svg|bmp|avif|mp4|webm|mov|m4v|mkv|mp3|wav|m4a|ogg|flac|pdf|canvas)$/i.test(t)) continue;
        const to = resolve(t);
        if (to) add(p.path, to);
        else {
          const key = 'missing:' + t.toLowerCase();
          if (!missing.has(key)) missing.set(key, t);
          add(p.path, key);
        }
      }
    });
    for (const [id, title] of missing) nodes.push({ id, title, kind: 'missing' });
    const mapTexts = await pooled(listing.maps, (m) => read(m.path));
    listing.maps.forEach((m, i) => {
      nodes.push({ id: m.path, title: m.title, kind: 'map' });
      const text = mapTexts[i];
      if (!text) return; /* a map that can't be read links nothing */
      try {
        for (const p of pagesOnMap(parseCanvas(text).canvas)) {
          const to = resolve(p);
          if (to) add(m.path, to);
        }
      } catch {
        /* not a canvas */
      }
    });
    return { nodes, links };
  }

  /* ---------- files and folders: made, renamed, moved, binned; never overwritten ---------- */

  /** someone else is editing it (a fresh lock), so it stays where it is */
  private inUse(rel: string): string | null {
    try {
      const held = fs.statSync(this.full(rel)).isFile() ? this.lockHolder(rel) : null;
      return held ? '“' + titleOf(rel) + '” is open for editing by ' + held.who + '. Try again when they’re done.' : null;
    } catch {
      return null;
    }
  }

  /* moves `from` to `to` (both absolute) if nothing is at `to`; a change of case alone goes via a spare name */
  private moveTo(from: string, to: string): void {
    if (from.toLowerCase() === to.toLowerCase() && from !== to) {
      const spare = from + '.' + process.pid + '.renaming';
      fs.renameSync(from, spare);
      fs.renameSync(spare, to);
      return;
    }
    if (fs.existsSync(to)) throw new Error('taken');
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
  }

  createFolder(parent: string, name: string): FileChange {
    const problem = nameProblem(name);
    if (problem) return { ok: false, reason: problem };
    const rel = (parent ? parent + '/' : '') + name.trim();
    const full = this.full(rel);
    if (fs.existsSync(full)) return { ok: false, reason: 'There is already something called “' + name.trim() + '” there.' };
    fs.mkdirSync(full, { recursive: true });
    return { ok: true, path: rel };
  }

  renamePath(rel: string, name: string): FileChange {
    const problem = nameProblem(name);
    if (problem) return { ok: false, reason: problem };
    const from = this.full(rel);
    if (!fs.existsSync(from)) return { ok: false, reason: 'It isn’t there any more.' };
    const busy = this.inUse(rel);
    if (busy) return { ok: false, reason: busy };
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const to = (parent ? parent + '/' : '') + name.trim();
    try {
      this.moveTo(from, this.full(to));
    } catch {
      return { ok: false, reason: 'There is already something called “' + name.trim() + '” there.' };
    }
    return { ok: true, path: to };
  }

  movePath(rel: string, toFolder: string): FileChange {
    const from = this.full(rel);
    if (!fs.existsSync(from)) return { ok: false, reason: 'It isn’t there any more.' };
    if (toFolder) this.full(toFolder);
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const to = (toFolder ? toFolder + '/' : '') + name;
    if (to === rel) return { ok: true, path: rel };
    if ((toFolder + '/').toLowerCase().startsWith(rel.toLowerCase() + '/')) return { ok: false, reason: 'A folder can’t go inside itself.' };
    const busy = this.inUse(rel);
    if (busy) return { ok: false, reason: busy };
    try {
      this.moveTo(from, this.full(to));
    } catch {
      return { ok: false, reason: 'There is already something called “' + name + '” in that folder.' };
    }
    return { ok: true, path: to };
  }

  /** Into .trash, as Obsidian's own "move to bin" does: nothing is deleted. */
  binPath(rel: string): Binned {
    const from = this.full(rel);
    if (!fs.existsSync(from)) return { ok: false, reason: 'It isn’t there any more.' };
    const busy = this.inUse(rel);
    if (busy) return { ok: false, reason: busy };
    const bin = path.join(this.root, BIN_DIR);
    fs.mkdirSync(bin, { recursive: true });
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const ext = fs.statSync(from).isFile() ? path.extname(name) : '';
    const stem = ext ? name.slice(0, -ext.length) : name;
    let binned = name;
    for (let i = 2; fs.existsSync(path.join(bin, binned)); i++) binned = stem + ' ' + i + ext;
    fs.renameSync(from, path.join(bin, binned));
    return { ok: true, from: rel, binned };
  }

  /** Out of .trash, back to `to`, if nothing has taken that place meanwhile. */
  unbinPath(binned: string, to: string): FileChange {
    const name = path.basename(binned.replace(/\\/g, '/'));
    const from = path.join(this.root, BIN_DIR, name);
    if (!name || name.startsWith('.') || !fs.existsSync(from)) return { ok: false, reason: 'It isn’t in the bin any more.' };
    try {
      this.moveTo(from, this.full(to));
    } catch {
      return { ok: false, reason: 'Something else is called that there now; it’s still in the bin (.trash).' };
    }
    return { ok: true, path: to };
  }

  /** Copies a file into Attachments/ under a name not yet used; the original is only read. */
  addAttachment(source: string): string {
    const dir = path.join(this.root, 'Attachments');
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(source);
    const stem = path.basename(source, ext).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim() || 'picture';
    let name = stem + ext.toLowerCase();
    /* a name used anywhere in the folder would make ![[name]] ambiguous */
    const taken = new Set(this.allFiles().map((f) => f.slice(f.lastIndexOf('/') + 1).toLowerCase()));
    for (let i = 2; taken.has(name.toLowerCase()) || fs.existsSync(path.join(dir, name)); i++) name = stem + ' ' + i + ext.toLowerCase();
    fs.copyFileSync(source, path.join(dir, name), fs.constants.COPYFILE_EXCL);
    return name;
  }
}

export { MAPS_DIR, PAGES_DIR };
