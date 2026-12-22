/*
 * Sessions: keys, the library index, names, YouTube links, times and the folder tree.
 *
 * Pure, so every rule here is unit-tested. The shapes and key formats are Video Notes'
 * own (app.js), so a session made in either app opens in the other.
 */

/* ---------- keys ---------- */

/*
 * Two vaults can hold the same video, so a session key says which vault it is in, the
 * vault outermost:  vault:v2|vnotes:Joe_1.mp4_65939131
 * A key with no prefix belongs to the first vault (everything written before vaults).
 * Derived keys (summary, trash) wrap the inner key and re-attach the vault.
 */
export const VAULT_RE = /^vault:([^|]+)\|([\s\S]+)$/;
export const LIB_KEY = 'vnotes:index';

export function withVault(id: string, inner: string): string {
  return id ? 'vault:' + id + '|' + inner : inner;
}
export function vaultOf(key: string): string {
  return VAULT_RE.exec(key || '')?.[1] ?? '';
}
export function innerOf(key: string): string {
  return VAULT_RE.exec(key || '')?.[2] ?? (key || '');
}
/** A key beside another one, in the same vault: siblingKey(k, 'vnotes:summary:') */
export function siblingKey(key: string, prefix: string): string {
  return withVault(vaultOf(key), prefix + innerOf(key));
}

/* A file session is keyed by name and size, so every coach's copy of the footage -
   wherever it sits on their disk - opens the same notes. */
export function fileKey(name: string, size: number, vaultId: string): string {
  return withVault(vaultId, 'vnotes:' + (name + '_' + size).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 150));
}
export function youtubeKey(videoId: string, vaultId: string): string {
  return withVault(vaultId, 'vnotes:yt:' + videoId);
}
/* A segment of a YouTube video is its own session, its notes timed from its start. */
export function clipKey(videoId: string, start: number, end: number, vaultId: string): string {
  return withVault(vaultId, 'vnotes:yt:' + videoId + '@' + start.toFixed(2) + '-' + end.toFixed(2));
}

/* ---------- the library ---------- */

export interface Segment {
  start: number;
  end: number;
}

/*
 * One session in the index. Unknown fields are kept: Video Notes and later phases add
 * their own (clipFiles, downloadedFrom...), and a save must never drop them.
 */
export interface LibraryEntry {
  key: string;
  kind: 'file' | 'youtube';
  label?: string | null;
  customName?: string;
  videoId?: string | null;
  url?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  filePath?: string;
  segment?: Segment;
  /** 'a/b' inside its vault's Sessions folder; absent at the top */
  folder?: string;
  /** a folder chosen before the session existed on disk: moved there once it does */
  placeIn?: string;
  noteCount?: number;
  lastOpened?: number;
  /** its video file was not where filePath says, last time it was opened */
  missing?: boolean;
  /** filled in by the main process on read; stripped again on write */
  vault?: string;
  vaultName?: string;
  [other: string]: unknown;
}

export function parseLibrary(raw: string | null): LibraryEntry[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((e): e is LibraryEntry => !!e && typeof e === 'object' && typeof (e as LibraryEntry).key === 'string') : [];
  } catch {
    return [];
  }
}

export function autoName(e: LibraryEntry): string {
  return e.label || e.fileName || e.videoId || 'Untitled';
}
/* What the user typed, else the file name or YouTube title. The key never changes, so
   renaming cannot detach notes. */
export function entryName(e: LibraryEntry): string {
  return e.customName?.trim() || autoName(e);
}
export function folderOf(e: LibraryEntry | null | undefined): string {
  return e?.folder ? String(e.folder) : '';
}

/** The session's vault, with the first vault standing in for unprefixed keys. */
export function vaultOfEntry(e: LibraryEntry, firstVault: string): string {
  return e.vault || vaultOf(e.key) || firstVault;
}

/* What opening a source says about it; the library entry is built from this. */
export interface SourceInfo {
  key: string;
  kind: 'file' | 'youtube';
  label: string;
  videoId?: string | null;
  url?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  filePath?: string | null;
  segment?: Segment;
}

/*
 * The library after a session was opened: its entry first, with fresh source details
 * and lastOpened, every other field kept. A new entry takes the folder it was made for.
 */
export function touchLibrary(
  library: LibraryEntry[],
  source: SourceInfo,
  opts: { now?: number; folder?: string; name?: string } = {}
): LibraryEntry[] {
  const was = library.find((e) => e.key === source.key);
  const rest = library.filter((e) => e.key !== source.key);
  const entry: LibraryEntry = was ? { ...was } : { key: source.key, kind: source.kind };
  if (!was && opts.folder) {
    entry.folder = opts.folder;
    entry.placeIn = opts.folder;
  }
  if (!was && opts.name) entry.customName = opts.name;
  entry.label = source.label;
  entry.videoId = source.videoId ?? null;
  entry.url = source.url ?? null;
  entry.fileName = source.fileName ?? null;
  entry.fileSize = source.fileSize ?? null;
  if (source.filePath) {
    entry.filePath = source.filePath;
    delete entry.missing;
  }
  if (source.segment) entry.segment = source.segment;
  entry.lastOpened = opts.now ?? Date.now();
  return [entry, ...rest];
}

/** Folder paths after a folder was renamed: everything in it, and under it, follows. */
export function renameFolderIn(library: LibraryEntry[], vaultId: string, firstVault: string, was: string, to: string): LibraryEntry[] {
  return library.map((e) => {
    if (vaultOfEntry(e, firstVault) !== vaultId) return e;
    const f = folderOf(e);
    if (f === was) return { ...e, folder: to };
    if (f.startsWith(was + '/')) return { ...e, folder: to + f.slice(was.length) };
    return e;
  });
}

/** A folder name as typed, made safe: no Windows-forbidden characters, no '..'. */
export function cleanRel(text: string): string {
  return String(text || '')
    .split(/[\\/]/)
    .map((x) => x.replace(/[<>:"|?*\u0000-\u001f]/g, '').trim().replace(/[. ]+$/, ''))
    .filter((x) => x && x !== '.' && x !== '..')
    .join('/');
}

/* ---------- YouTube links and times ---------- */

function parseTimeParam(v: string | null): number {
  if (!v) return 0;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(s);
  if (!m || (!m[1] && !m[2] && !m[3])) return 0;
  return +(m[1] || 0) * 3600 + +(m[2] || 0) * 60 + +(m[3] || 0);
}

/** A YouTube video from a link (watch, youtu.be, shorts, embed, live) or a bare id. */
export function parseYouTube(str: string): { videoId: string; startAt: number } | null {
  if (!str) return null;
  const s = String(str).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return { videoId: s, startAt: 0 };
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  let id: string | null | undefined = null;
  if (host === 'youtu.be') {
    id = url.pathname.slice(1).split('/')[0];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname)?.[1];
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  return { videoId: id, startAt: parseTimeParam(url.searchParams.get('t') || url.searchParams.get('start') || '') };
}

/* What people type for a moment: 90, 1:30, 1:02:03, 2:05.5, or YouTube's 1h2m3s.
   null for anything unreadable, so "nothing" and "zero" stay apart. */
export function parseClock(v: string): number | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
  if (m) {
    const mins = +m[2]!;
    const secs = parseFloat(m[3]!);
    if (mins > 59 || secs >= 60) return null;
    return +(m[1] || 0) * 3600 + mins * 60 + secs;
  }
  if (/^(?:\d+h)?(?:\d+m)?(?:\d+s)?$/i.test(s)) {
    const t = parseTimeParam(s);
    if (t) return t;
  }
  return null;
}

/** 0:05, 1:30, 1:02:03 */
export function fmt(t: number): string {
  const s = Math.max(0, Math.floor(t || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec;
}

export function relTime(ts: number | undefined, now = Date.now()): string {
  if (!ts) return '';
  const d = now - ts;
  if (d < 60e3) return 'just now';
  if (d < 3600e3) return Math.round(d / 60e3) + ' min ago';
  if (d < 86400e3) return Math.round(d / 3600e3) + 'h ago';
  if (d < 172800e3) return 'yesterday';
  if (d < 2592000e3) return Math.round(d / 86400e3) + ' days ago';
  return new Date(ts).toLocaleDateString();
}

/* ---------- the tree ---------- */

export interface TreeVault {
  id: string;
  name: string;
  available: boolean;
}

export interface TreeFolder {
  /** a stable id for folding: the path as drawn, vault name included */
  path: string;
  name: string;
  vaultId: string;
  /** 'a/b' inside the vault; '' on a vault's own row */
  folder: string;
  isVaultRoot: boolean;
  folders: TreeFolder[];
  sessions: LibraryEntry[];
  /** sessions here and in every folder below */
  count: number;
}

export interface Tree {
  folders: TreeFolder[];
  /** sessions not in any folder, when there is only one vault */
  loose: LibraryEntry[];
}

/*
 * The sessions tree, shaped the way the folders are on disk. With more than one vault,
 * each vault is a top-level row. Empty folders still show, which is why the folders
 * come from the vaults as well as from the sessions. A filter matches session names and
 * folder paths; `onlyVault` limits it to one vault (the vault picker).
 */
export function buildTree(
  library: LibraryEntry[],
  vaults: TreeVault[],
  folders: Record<string, string[]>,
  opts: { filter?: string; onlyVault?: string } = {}
): Tree {
  const q = (opts.filter ?? '').trim().toLowerCase();
  const first = vaults[0]?.id ?? '';
  const showVault = vaults.length > 1;
  const nameOf = (id: string) => vaults.find((v) => v.id === id)?.name || 'Vault';
  const inView = (id: string) => !opts.onlyVault || id === opts.onlyVault;

  const root: TreeFolder = { path: '', name: '', vaultId: '', folder: '', isVaultRoot: false, folders: [], sessions: [], count: 0 };
  const byPath = new Map<string, TreeFolder>();

  function nodeFor(vaultId: string, folder: string): TreeFolder {
    const segs = (showVault ? [nameOf(vaultId)] : []).concat(folder.split('/').map((p) => p.trim()).filter(Boolean));
    let at = root;
    let acc = vaultId + ':';
    const rel: string[] = [];
    segs.forEach((part, i) => {
      const isVaultRoot = showVault && i === 0;
      if (!isVaultRoot) rel.push(part);
      acc += '/' + part;
      let next = byPath.get(acc);
      if (!next) {
        next = { path: acc, name: part, vaultId, folder: rel.join('/'), isVaultRoot, folders: [], sessions: [], count: 0 };
        byPath.set(acc, next);
        at.folders.push(next);
      }
      at = next;
    });
    return at;
  }

  const treePath = (e: LibraryEntry) => {
    const f = folderOf(e);
    if (!showVault) return f;
    const v = nameOf(vaultOfEntry(e, first));
    return f ? v + '/' + f : v;
  };

  for (const v of vaults) {
    if (!v.available || !inView(v.id)) continue;
    if (showVault && !q) nodeFor(v.id, '');
    for (const f of folders[v.id] ?? []) {
      if (q && !f.toLowerCase().includes(q) && !nameOf(v.id).toLowerCase().includes(q)) continue;
      nodeFor(v.id, f);
    }
  }

  for (const e of library) {
    const vid = vaultOfEntry(e, first);
    if (!inView(vid)) continue;
    if (q && !entryName(e).toLowerCase().includes(q) && !treePath(e).toLowerCase().includes(q)) continue;
    nodeFor(vid, folderOf(e)).sessions.push(e);
  }

  const sortAndCount = (n: TreeFolder): number => {
    n.folders.sort((a, b) => a.name.localeCompare(b.name));
    n.count = n.sessions.length + n.folders.reduce((t, k) => t + sortAndCount(k), 0);
    return n.count;
  };
  sortAndCount(root);
  return { folders: root.folders, loose: root.sessions };
}
