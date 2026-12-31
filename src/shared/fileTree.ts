/*
 * The Systems folder as a tree, the way Obsidian's file explorer shows a vault: folders
 * first, then files, each A–Z; empty folders too. Pure, so it is tested without a disk.
 */
import type { SystemsListing } from './api';

export type FileKind = 'page' | 'map' | 'picture' | 'video' | 'other';

export interface TreeFile {
  kind: FileKind;
  /** the file's name as it is on disk */
  name: string;
  /** what the row says: a page or map without its extension, anything else whole */
  title: string;
  path: string;
}

export interface TreeFolder {
  name: string;
  /** '' for the top */
  path: string;
  folders: TreeFolder[];
  files: TreeFile[];
}

export function fileKind(path: string): FileKind {
  if (/\.md$/i.test(path)) return 'page';
  if (/\.canvas$/i.test(path)) return 'map';
  if (/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path)) return 'picture';
  if (/\.(mp4|webm|mov|m4v|mkv)$/i.test(path)) return 'video';
  return 'other';
}

const az = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

export function buildTree(listing: Pick<SystemsListing, 'pages' | 'maps' | 'folders'> & { files?: SystemsListing['files'] }): TreeFolder {
  const root: TreeFolder = { name: '', path: '', folders: [], files: [] };
  const byPath = new Map<string, TreeFolder>([['', root]]);
  const folder = (path: string): TreeFolder => {
    const known = byPath.get(path);
    if (known) return known;
    const cut = path.lastIndexOf('/');
    const parent = folder(cut < 0 ? '' : path.slice(0, cut));
    const made: TreeFolder = { name: path.slice(cut + 1), path, folders: [], files: [] };
    parent.folders.push(made);
    byPath.set(path, made);
    return made;
  };
  for (const f of listing.folders) folder(f);
  for (const f of [...listing.pages, ...listing.maps, ...(listing.files ?? [])]) {
    const cut = f.path.lastIndexOf('/');
    const name = f.path.slice(cut + 1);
    const kind = fileKind(f.path);
    folder(cut < 0 ? '' : f.path.slice(0, cut)).files.push({
      kind,
      name,
      title: kind === 'page' || kind === 'map' ? name.replace(/\.(md|canvas)$/i, '') : name,
      path: f.path
    });
  }
  const sort = (d: TreeFolder): void => {
    d.folders.sort((a, b) => az(a.name, b.name));
    d.files.sort((a, b) => az(a.title, b.title) || az(a.name, b.name));
    d.folders.forEach(sort);
  };
  sort(root);
  return root;
}

/**
 * The tree cut down to files whose title or path holds the words, and the folders on the
 * way to them; null when nothing matches.
 */
export function filterTree(d: TreeFolder, query: string): TreeFolder | null {
  const q = query.trim().toLowerCase();
  if (!q) return d;
  const files = d.files.filter((f) => (f.title + ' ' + f.path).toLowerCase().includes(q));
  const folders = d.folders.map((f) => (f.name.toLowerCase().includes(q) ? f : filterTree(f, q))).filter((f): f is TreeFolder => !!f);
  if (!files.length && !folders.length && d.path) return null;
  return { ...d, files, folders };
}

/** The folders a path sits in, outermost first: "A/B/c.md" → ["A", "A/B"]. */
export function foldersAbove(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** How many files a folder holds, all the way down. */
export function countFiles(d: TreeFolder): number {
  return d.files.length + d.folders.reduce((n, f) => n + countFiles(f), 0);
}
