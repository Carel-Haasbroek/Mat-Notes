import * as fs from 'node:fs';
import * as path from 'node:path';
import { FolderStore } from './storage/folderstore.ts';

/*
 * Import from Video Notes.
 *
 * Mat Notes keeps sessions in Video Notes' own format, so an import is a copy: each
 * session folder of a Video Notes vault is copied into a Mat Notes vault's Sessions
 * folder at the same folder path. Nothing is ever overwritten. A file already there
 * that is identical is skipped; one that differs stays exactly as it is, and the
 * incoming copy goes in beside it under another name the store also reads - the same
 * way it already reads a conflicted copy from Drive - so both sides' notes are unioned.
 *
 * The Video Notes folder is only ever read. Only session files and drawings are
 * copied; anything else that happens to live in that folder is left out.
 *
 * Every session is counted on both sides, and checked right after it is copied: every
 * note, comment, summary and clip the Video Notes side shows must show in Mat Notes.
 * A mismatch stops the import there and says which session.
 */

export interface Counts {
  sessions: number;
  notes: number;
  comments: number;
  drawings: number;
  summaries: number;
  clips: number;
}

export interface ImportCheck {
  source: Counts;
  target: Counts;
  /** sessions that are not in the Mat Notes vault yet */
  fresh: number;
  /** sessions already there, which get merged */
  existing: number;
}

export interface ImportReport extends ImportCheck {
  ok: boolean;
  after: Counts;
  /** files copied in */
  copied: number;
  /** files that differed, copied in beside the one already there */
  besides: number;
  /** notes Video Notes has that were deleted in Mat Notes, and stay deleted */
  stillDeleted: number;
  /** where a mismatch stopped the import */
  problem?: string;
  /** how many sessions were done before it stopped (all of them if ok) */
  done: number;
}

const SUFFIX = ' (from Video Notes)';
const SESSION_FILE = /^(session\.json|(notes|deleted|summary|trash|clips|angles)(\..+)?\.(json|md))$/i;
const SUMMARY_META = /\.meta\.json$/i;
const LIBRARY = /^library(\..+)?\.json$/i;

const SUMMARIES = 'vnotes:summaries:';
const CLIPS = 'vnotes:clips:';

/*
 * A folder store that cannot write. Reading a store can refresh its paths.json cache;
 * here that is a no-op, so opening a Video Notes vault never changes a byte in it.
 */
class ReadOnlyStore extends FolderStore {
  _savePaths(): void {
    /* never written */
  }
  set(): boolean {
    throw new Error('the Video Notes folder is read-only here');
  }
}

export function openReadOnly(root: string): FolderStore {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error('That folder does not exist.');
  return new ReadOnlyStore(root, 'mat-notes-import');
}

interface SessionView {
  notes: Map<string, Set<string>>; /* note id -> comment ids */
  drawings: number;
  summaries: string[];
  clips: Set<string>;
}

const parse = (raw: unknown): any => {
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/* comment ids of a note, counting a note from before threads as one comment */
function commentIds(n: any): string[] {
  if (Array.isArray(n.comments) && n.comments.length) return n.comments.map((c: any, i: number) => String(c?.id ?? 'c' + i));
  return typeof n.text === 'string' && n.text.trim() ? ['legacy'] : [];
}

/* sessions with anything in them: notes, a summary or clips */
function sessionKeys(store: any): string[] {
  const have = new Set<string>(store.keys());
  return Object.keys(store.paths).filter((k) => have.has(k) || have.has('vnotes:summary:' + k) || have.has(CLIPS + k));
}

function view(store: any, key: string): SessionView {
  const notes = new Map<string, Set<string>>();
  let drawings = 0;
  const list = parse(store.get(key));
  if (Array.isArray(list)) {
    for (const n of list) {
      if (!n || n.id === undefined) continue;
      notes.set(String(n.id), new Set(commentIds(n)));
      if (n.image) drawings++;
    }
  }
  const sums = parse(store.get(SUMMARIES + key));
  const summaries = Array.isArray(sums) ? sums.filter((s: any) => typeof s?.text === 'string' && s.text.trim()).map((s: any) => s.text.trim()) : [];
  const clipDoc = parse(store.get(CLIPS + key));
  const clips = new Set<string>(Array.isArray(clipDoc?.clips) ? clipDoc.clips.map((c: any) => String(c.id)) : []);
  return { notes, drawings, summaries, clips };
}

function add(c: Counts, v: SessionView): void {
  c.sessions++;
  c.notes += v.notes.size;
  for (const ids of v.notes.values()) c.comments += ids.size;
  c.drawings += v.drawings;
  c.summaries += v.summaries.length;
  c.clips += v.clips.size;
}

const zero = (): Counts => ({ sessions: 0, notes: 0, comments: 0, drawings: 0, summaries: 0, clips: 0 });

export function count(store: any): Counts {
  const c = zero();
  for (const k of sessionKeys(store)) add(c, view(store, k));
  return c;
}

/** What an import would bring, before anything is copied. */
export function checkImport(source: any, target: any): ImportCheck {
  const keys = sessionKeys(source);
  target.rescan();
  const existing = keys.filter((k) => target.paths[k]).length;
  return { source: count(source), target: count(target), fresh: keys.length - existing, existing };
}

/* ---------- copying ---------- */

function same(a: string, b: string): boolean {
  try {
    const x = fs.statSync(a);
    const y = fs.statSync(b);
    if (x.size !== y.size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

/* the name an incoming file takes beside a different one already there; each still
   matches the pattern the store reads */
function besideName(name: string, n: number): string {
  const tag = n > 1 ? SUFFIX.slice(0, -1) + ' ' + n + ')' : SUFFIX;
  const plain = n > 1 ? 'from-video-notes-' + n : 'from-video-notes';
  const lower = name.toLowerCase();
  if (lower === 'session.json') return 'notes.' + plain + '.json';
  if (lower === 'summary.md') return 'summary.' + plain + '.md';
  if (lower === 'summary.meta.json') return 'summary.' + plain + '.meta.json';
  if (lower === 'trash.json') return 'trash.' + plain + '.json';
  if (lower === 'library.json') return 'library.' + plain + '.json';
  const ext = SUMMARY_META.test(name) ? '.meta.json' : path.extname(name);
  return name.slice(0, name.length - ext.length) + tag + ext;
}

interface Tally {
  copied: number;
  besides: number;
}

/* Copies one file in without overwriting anything; returns the name it has there. */
function copyIn(src: string, dstDir: string, name: string, t: Tally): string {
  fs.mkdirSync(dstDir, { recursive: true });
  const plain = path.join(dstDir, name);
  if (!fs.existsSync(plain)) {
    fs.copyFileSync(src, plain, fs.constants.COPYFILE_EXCL);
    t.copied++;
    return name;
  }
  if (same(src, plain)) return name;
  for (let n = 1; ; n++) {
    const alt = besideName(name, n);
    const p = path.join(dstDir, alt);
    if (!fs.existsSync(p)) {
      fs.copyFileSync(src, p, fs.constants.COPYFILE_EXCL);
      t.copied++;
      t.besides++;
      return alt;
    }
    if (same(src, p)) return alt;
  }
}

function copySession(srcDir: string, dstDir: string, t: Tally): void {
  const names = fs.readdirSync(srcDir);
  for (const name of names) {
    const p = path.join(srcDir, name);
    if (!SESSION_FILE.test(name) || SUMMARY_META.test(name) || !fs.statSync(p).isFile()) continue;
    const landed = copyIn(p, dstDir, name, t);
    /* a summary's meta file follows its summary, so the pair stays matched */
    if (/\.md$/i.test(name)) {
      const meta = name.replace(/\.md$/i, '.meta.json');
      const metaSrc = path.join(srcDir, meta);
      const metaDst = path.join(dstDir, landed.replace(/\.md$/i, '.meta.json'));
      if (fs.existsSync(metaSrc) && !fs.existsSync(metaDst)) {
        fs.copyFileSync(metaSrc, metaDst, fs.constants.COPYFILE_EXCL);
        t.copied++;
      }
    }
  }
  /* drawings are named after their note, so one already there is the same drawing */
  const drawings = path.join(srcDir, 'drawings');
  if (fs.existsSync(drawings) && fs.statSync(drawings).isDirectory()) {
    const to = path.join(dstDir, 'drawings');
    for (const name of fs.readdirSync(drawings)) {
      const p = path.join(drawings, name);
      if (!fs.statSync(p).isFile() || fs.existsSync(path.join(to, name))) continue;
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(p, path.join(to, name), fs.constants.COPYFILE_EXCL);
      t.copied++;
    }
  }
}

/* note ids and clip ids a Mat Notes coach deleted, which an import must not undo */
function deletions(dirs: string[]): { notes: Set<string>; clips: Set<string> } {
  const notes = new Set<string>();
  const clips = new Set<string>();
  for (const dir of dirs) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      const doc = parse(readText(path.join(dir, n)));
      if (/^deleted\..+\.json$/i.test(n) && Array.isArray(doc)) for (const id of doc) notes.add(String(id));
      if (/^clips\..+\.json$/i.test(n) && Array.isArray(doc?.removed?.clips)) for (const r of doc.removed.clips) clips.add(String(r?.id));
    }
  }
  return { notes, clips };
}

function readText(p: string): string | null {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function dirsOf(store: any, key: string): string[] {
  const rels = [store.paths[key], ...(store.extra[key] ?? [])].filter(Boolean) as string[];
  return rels.map((r) => path.join(store.root, r));
}

/* where a session goes: where the vault already keeps it, else the same folder path,
   else beside it if that path is taken by something else */
function destination(target: any, key: string, rel: string): string {
  if (target.paths[key]) return path.join(target.root, target.paths[key]);
  const want = path.join(target.root, rel);
  const free = (p: string) => !fs.existsSync(p) || (fs.statSync(p).isDirectory() && fs.readdirSync(p).length === 0);
  if (free(want)) return want;
  for (let n = 1; ; n++) {
    const p = want + (n > 1 ? SUFFIX.slice(0, -1) + ' ' + n + ')' : SUFFIX);
    if (free(p)) return p;
  }
}

/**
 * Copies every session of a Video Notes vault into a Mat Notes vault's Sessions folder.
 * `target` is that vault's live store, so it sees the new sessions straight away.
 */
export function runImport(source: any, target: any): ImportReport {
  const before = checkImport(source, target);
  const t: Tally = { copied: 0, besides: 0 };
  let stillDeleted = 0;
  let done = 0;
  let problem: string | undefined;

  const keys = sessionKeys(source);
  for (const key of keys) {
    const want = view(source, key);
    target.rescan();
    const gone = deletions(target.paths[key] ? dirsOf(target, key) : []);
    const srcDirs = dirsOf(source, key);
    for (const dir of srcDirs) {
      const rel = path.relative(source.root, dir);
      const dst = destination(target, key, rel);
      copySession(dir, dst, t);
      target.rescan();
      /* A session holding only a summary has no file that names it; Video Notes knew it
         from its paths index, so the vault's own index records it here the same way. */
      if (!target.paths[key] && fs.existsSync(dst)) {
        target.paths[key] = path.relative(target.root, dst);
        target._savePaths();
      }
    }

    /* checked before going on */
    const got = view(target, key);
    const where = (path.relative(source.root, srcDirs[0] ?? '') || key).split(path.sep).join('/');
    for (const [id, comments] of want.notes) {
      const have = got.notes.get(id);
      if (!have) {
        if (gone.notes.has(id)) {
          stillDeleted++;
          continue;
        }
        problem = '“' + where + '”: a note did not come across.';
        break;
      }
      for (const c of comments) {
        if (!have.has(c) && !(c === 'legacy' && have.size)) {
          problem = '“' + where + '”: a comment did not come across.';
          break;
        }
      }
      if (problem) break;
    }
    if (!problem) {
      for (const s of want.summaries) if (!got.summaries.includes(s)) problem = '“' + where + '”: a summary did not come across.';
      for (const c of want.clips) if (!got.clips.has(c) && !gone.clips.has(c)) problem = '“' + where + '”: a clip did not come across.';
    }
    if (problem) break;
    done++;
  }

  /* the session index last, so a stopped import shows only what it finished */
  if (!problem) {
    for (const name of fs.readdirSync(source.root)) {
      const p = path.join(source.root, name);
      if (LIBRARY.test(name) && fs.statSync(p).isFile()) copyIn(p, target.root, name, t);
    }
    target.rescan();
  }

  return {
    ...before,
    ok: !problem,
    after: count(target),
    copied: t.copied,
    besides: t.besides,
    stillDeleted,
    problem,
    done
  };
}

/* ---------- where Video Notes keeps things ---------- */

export interface VideoNotesVault {
  name: string;
  path: string;
  available: boolean;
}

/** Video Notes' vaults, from its own list; its built-in notes folder if it has no list. */
export function videoNotesVaults(dataDir: string): VideoNotesVault[] {
  const list = parse(readText(path.join(dataDir, 'vaults.json')));
  const out: VideoNotesVault[] = [];
  if (Array.isArray(list?.vaults)) {
    for (const v of list.vaults) {
      if (!v || typeof v.path !== 'string') continue;
      out.push({ name: String(v.name || path.basename(v.path)), path: v.path, available: fs.existsSync(v.path) });
    }
  }
  const builtIn = path.join(dataDir, 'Notes');
  if (!out.some((v) => path.resolve(v.path) === path.resolve(builtIn)) && fs.existsSync(builtIn)) {
    out.unshift({ name: 'My notes', path: builtIn, available: true });
  }
  return out;
}

/** The name, coach id and look Video Notes was using, if it has any. */
export function videoNotesPrefs(dataDir: string): { userName: string; authorId: string; legacyAuthor: string; theme: string } | null {
  const p = parse(readText(path.join(dataDir, 'prefs.json')));
  if (!p || typeof p !== 'object' || !p.userName) return null;
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  return { userName: s(p.userName), authorId: s(p.authorId), legacyAuthor: s(p.legacyAuthor), theme: s(p.theme) };
}

/** Is one folder the other, or inside it? */
export function overlaps(a: string, b: string): boolean {
  const x = path.resolve(a).toLowerCase();
  const y = path.resolve(b).toLowerCase();
  const inside = (p: string, q: string) => p === q || p.startsWith(q.endsWith(path.sep) ? q : q + path.sep);
  return inside(x, y) || inside(y, x);
}
