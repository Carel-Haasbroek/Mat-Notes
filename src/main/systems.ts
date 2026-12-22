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

import { parseCanvas, serializeCanvas, emptyCanvas } from '../shared/canvas.ts';
import { MAPS_DIR, NEW_PAGE_TEXT, PAGES_DIR, cleanTitle, mapPath, pagePath, resolvePage, sameTitle, titleOf, titleProblem } from '../shared/pages.ts';
import type { SystemsFile, SystemsListing, MapRead, SaveResult } from '../shared/api.ts';
import { writableDir } from './storage/vaults.ts';

export const SYSTEMS_DIR = 'Systems';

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
  writeMap(rel: string, canvasText: string, baseVersion: string): SaveResult {
    if (!/\.canvas$/i.test(rel)) throw new Error('not a map: ' + rel);
    const file = this.full(rel);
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
}

export { MAPS_DIR, PAGES_DIR };
