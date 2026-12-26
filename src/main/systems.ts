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
import type { GraphData, SystemsFile, SystemsListing, MapRead, SaveResult } from '../shared/api.ts';
import { writableDir } from './storage/vaults.ts';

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

  list(): SystemsListing {
    const maps: SystemsFile[] = [];
    const pages: SystemsFile[] = [];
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
        if (e.isDirectory()) walk(full, r);
        else if (/\.(canvas|md)$/i.test(e.name) && !/\.part$/i.test(e.name)) {
          let modified = 0;
          try {
            modified = fs.statSync(full).mtimeMs;
          } catch {
            /* gone between the listing and the look */
          }
          (/\.canvas$/i.test(e.name) ? maps : pages).push({ path: r, title: titleOf(r), modified });
        }
      }
    };
    walk(this.root, '');
    const byTitle = (a: SystemsFile, b: SystemsFile) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.path.localeCompare(b.path);
    return { exists: fs.existsSync(this.root), writable: this.writable(), maps: maps.sort(byTitle), pages: pages.sort(byTitle) };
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
  ensurePage(title: string): { ok: true; path: string; created: boolean } | { ok: false; reason: string } {
    const problem = titleProblem(title);
    if (problem) return { ok: false, reason: problem };
    const existing = resolvePage(cleanTitle(title), this.list().pages.map((p) => p.path));
    if (existing) return { ok: true, path: existing, created: false };
    const rel = pagePath(title);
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
  graph(): GraphData {
    const listing = this.list();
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
    for (const p of listing.pages) {
      let text = '';
      try {
        text = fs.readFileSync(this.full(p.path), 'utf8');
      } catch {
        continue;
      }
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
    }
    for (const [id, title] of missing) nodes.push({ id, title, kind: 'missing' });
    for (const m of listing.maps) {
      nodes.push({ id: m.path, title: m.title, kind: 'map' });
      try {
        for (const p of pagesOnMap(parseCanvas(fs.readFileSync(this.full(m.path), 'utf8')).canvas)) {
          const to = resolve(p);
          if (to) add(m.path, to);
        }
      } catch {
        /* a map that can't be read links nothing */
      }
    }
    return { nodes, links };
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
