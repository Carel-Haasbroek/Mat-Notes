/*
 * A student's own copy of a map, in a vault they can write to (the team vault is
 * read-only for them). The copy remembers where it came from and the version it was
 * copied at, so it can say when the original changes; it never updates itself.
 *
 * Only adds: the map is written under a name not yet used, a page the student already
 * has is kept as theirs, and pictures are copied only to places not yet taken.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { pagesOnMap, serializeCanvas } from '../shared/canvas.ts';
import { embedsIn, embedKind, parseMarkdown } from '../shared/markdown.ts';
import { mapPath, titleOf } from '../shared/pages.ts';
import { Systems } from './systems.ts';

export interface CopyOf {
  vault: string;
  vaultName: string;
  path: string;
  /** the original's version when copied, or when last marked seen */
  version: string;
  copied: string;
}

export interface CopyResult {
  path: string;
  pagesCopied: number;
  pagesKept: number;
  pictures: number;
}

export function copyMapTo(src: Systems, rel: string, dst: Systems, from: { vault: string; vaultName: string }): CopyResult {
  const read = src.readMap(rel);
  const canvas = structuredClone(read.canvas);
  const res: CopyResult = { path: '', pagesCopied: 0, pagesKept: 0, pictures: 0 };
  const srcFiles = src.allFiles();

  /*
   * A picture or clip, copied to the same place in the student's Systems folder as in the
   * team's, so the page's ![[Media/grip.png]] or the map's box finds it as written. A file
   * the student already has there (or, for a bare name, anywhere) is kept as theirs.
   */
  const dstNames = new Set(dst.allFiles().map((f) => f.slice(f.lastIndexOf('/') + 1).toLowerCase()));
  const dstPaths = new Set(dst.allFiles().map((f) => f.toLowerCase()));
  const copyFile = (name: string): void => {
    const file = src.resolveFile(name, srcFiles);
    if (!file || /\.(md|canvas)$/i.test(file)) return;
    const base = file.slice(file.lastIndexOf('/') + 1).toLowerCase();
    const byPath = name.replace(/\\/g, '/').includes('/');
    if (dstPaths.has(file.toLowerCase()) || (!byPath && dstNames.has(base))) return;
    try {
      const to = dst.full(file);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(src.full(file), to, fs.constants.COPYFILE_EXCL);
      dstNames.add(base);
      dstPaths.add(file.toLowerCase());
      res.pictures++;
    } catch {
      /* there after all: theirs is kept */
    }
  };

  /* pages: the copy's boxes point at the student's pages of the same names */
  const moved = new Map<string, string>();
  for (const pagePath of pagesOnMap(canvas)) {
    const real = src.resolveFile(pagePath, srcFiles);
    const made = dst.ensurePage(titleOf(pagePath));
    if (!made.ok) continue;
    moved.set(pagePath, made.path);
    if (!made.created) {
      res.pagesKept++;
      continue;
    }
    const text = real ? fs.readFileSync(src.full(real), 'utf8') : '';
    if (text) fs.writeFileSync(dst.full(made.path), text, 'utf8');
    res.pagesCopied++;
    /* the pictures and clips it shows */
    for (const name of embedsIn(parseMarkdown(text))) if (embedKind(name) !== 'page') copyFile(name);
  }
  /* picture and clip boxes on the map itself */
  for (const n of canvas.nodes) if (n.type === 'file' && n.file && !/\.(md|canvas)$/i.test(n.file)) copyFile(n.file);
  for (const n of canvas.nodes) if (n.type === 'file' && n.file && moved.has(n.file)) n.file = moved.get(n.file)!;

  const copyOf: CopyOf = { vault: from.vault, vaultName: from.vaultName, path: rel, version: read.version, copied: new Date().toISOString() };
  canvas.matnotes = { ...(canvas.matnotes as object | undefined), copyOf };

  const title = titleOf(rel);
  const listed = new Set(dst.list().maps.map((m) => m.path.toLowerCase()));
  const free = (r: string) => !listed.has(r.toLowerCase()) && !fs.existsSync(dst.full(r));
  let out = mapPath(title);
  if (!free(out)) out = mapPath(title + ' (my copy)');
  for (let i = 2; !free(out); i++) out = mapPath(title + ' (my copy ' + i + ')');
  const file = dst.full(out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, serializeCanvas(canvas), { encoding: 'utf8', flag: 'wx' });
  res.path = out;
  return res;
}
