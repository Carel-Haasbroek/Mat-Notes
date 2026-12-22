/*
 * Export all notes and import backup, in Video Notes' backup format
 * ('video-notes-backup', version 1), so a file made by either app restores in the
 * other. Restoring only ever adds: it never overwrites a note or a summary and never
 * removes anything the file lacks. Pure, so every rule here is unit-tested.
 */
import { commentsOf, type Note } from './notes';
import { LIB_KEY, innerOf, vaultOf, withVault, type LibraryEntry } from './sessions';

export const BACKUP_FORMAT = 'video-notes-backup';
export const SUMMARY_PREFIX = 'vnotes:summary:';
export const CLIPS_PREFIX = 'vnotes:clips:';
export const ANGLES_PREFIX = 'vnotes:angles:';

/** a session's camera angles, as a backup carries them (Mat Notes only) */
export interface AngleRecord {
  id: string;
  [other: string]: unknown;
}

export interface Summary {
  text: string;
  updated?: number;
  author?: string;
}

export interface Clip {
  id: string;
  start: number;
  end: number;
  [other: string]: unknown;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  saved: string;
  /** vault id -> name, so a restore on another machine finds the same vault by name */
  vaults: Record<string, string>;
  library: LibraryEntry[];
  videos: Record<string, Note[]>;
  summaries: Record<string, Summary>;
  clips: Record<string, Clip[]>;
  /** Mat Notes' synced angles; Video Notes ignores the field */
  angles?: Record<string, AngleRecord[]>;
}

export function isNoteList(v: unknown): v is Note[] {
  return Array.isArray(v) && v.every((n) => !!n && typeof n === 'object' && (n as Note).id !== undefined && typeof (n as Note).time === 'number');
}

const parse = (raw: string | null): unknown => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/* the keys a backup reads: every session's notes, summary and clips; not the index
   (sent whole as `library`), and not the trash */
export function backupKeys(keys: string[]): string[] {
  return keys.filter((k) => {
    const inner = innerOf(k);
    return inner.startsWith('vnotes:') && inner !== LIB_KEY && !inner.startsWith('vnotes:trash:') && !inner.startsWith('vnotes:summaries:') && inner !== 'vnotes:prefs';
  });
}

/* A clip as it goes into a file: what it is, without what this machine did with it. */
export function plainClip(c: Clip): Clip {
  const { exportedPath: _p, exportedAt: _a, ...rest } = c as Clip & { exportedPath?: unknown; exportedAt?: unknown };
  return rest;
}

/** The backup file from every stored value, and a count of what is in it. */
export function buildBackup(
  rows: { key: string; value: string | null }[],
  library: LibraryEntry[],
  vaults: { id: string; name: string }[],
  now = new Date()
): { backup: Backup; notes: number; sessions: number; summaries: number; clips: number; angles: number } {
  const videos: Record<string, Note[]> = {};
  const summaries: Record<string, Summary> = {};
  const clips: Record<string, Clip[]> = {};
  const angles: Record<string, AngleRecord[]> = {};
  let angleCount = 0;
  let notes = 0;
  let clipCount = 0;
  for (const r of rows) {
    const inner = innerOf(r.key);
    const v = parse(r.value);
    if (inner.startsWith(SUMMARY_PREFIX)) {
      const s = v as Summary | null;
      if (s && typeof s.text === 'string' && s.text.trim()) summaries[r.key] = s;
    } else if (inner.startsWith(ANGLES_PREFIX)) {
      const list = (v as { angles?: AngleRecord[] } | null)?.angles;
      if (Array.isArray(list) && list.length) {
        angles[r.key] = list;
        angleCount += list.length;
      }
    } else if (inner.startsWith(CLIPS_PREFIX)) {
      const list = (v as { clips?: Clip[] } | null)?.clips;
      if (Array.isArray(list) && list.length) {
        clips[r.key] = list.map(plainClip);
        clipCount += list.length;
      }
    } else if (isNoteList(v) && v.length) {
      videos[r.key] = v;
      notes += v.length;
    }
  }
  /* the index without what this machine adds on read */
  const lib = library.map((e) => {
    const { vault: _v, vaultName: _n, ...rest } = e;
    return rest as LibraryEntry;
  });
  return {
    backup: {
      format: BACKUP_FORMAT,
      version: 1,
      saved: now.toISOString(),
      vaults: Object.fromEntries(vaults.map((v) => [v.id, v.name])),
      library: lib,
      videos,
      summaries,
      clips,
      angles
    },
    notes,
    sessions: Object.keys(videos).length,
    summaries: Object.keys(summaries).length,
    clips: clipCount,
    angles: angleCount
  };
}

export function parseBackup(text: string): Backup | null {
  const v = parse(text) as Partial<Backup> | null;
  if (!v || v.format !== BACKUP_FORMAT || !v.videos || typeof v.videos !== 'object') return null;
  return {
    format: BACKUP_FORMAT,
    version: 1,
    saved: typeof v.saved === 'string' ? v.saved : '',
    vaults: v.vaults && typeof v.vaults === 'object' ? v.vaults : {},
    library: Array.isArray(v.library) ? v.library : [],
    videos: v.videos,
    summaries: v.summaries && typeof v.summaries === 'object' ? v.summaries : {},
    clips: v.clips && typeof v.clips === 'object' ? v.clips : {},
    angles: v.angles && typeof v.angles === 'object' ? v.angles : {}
  };
}

/*
 * Where a key from a backup goes here. Vaults are matched by name, since the same vault
 * has another id on another machine; a key from a vault this machine does not have, or
 * from before vaults, goes to the vault new sessions go to.
 */
export function restoreKey(payloadKey: string, data: Pick<Backup, 'vaults'>, vaults: { id: string; name: string }[], fallback: string): string {
  const id = vaultOf(payloadKey);
  const inner = innerOf(payloadKey);
  const wanted = id ? data.vaults[id] : undefined;
  const match = wanted ? vaults.find((v) => v.name === wanted) : undefined;
  return withVault(match?.id ?? fallback, inner);
}

/*
 * Two coaches can each hold the same note and add to it, so a merge matches notes by id
 * and unions their threads by comment id. Nothing is ever replaced or removed.
 */
export function mergeNoteLists(existing: Note[], incoming: Note[]): { notes: Note[]; addedNotes: number; addedComments: number } {
  const out = existing.map((n) => ({ ...n }));
  const byId = new Map(out.map((n) => [n.id, n]));
  let addedNotes = 0;
  let addedComments = 0;
  for (const n of incoming) {
    if (!n || n.id === undefined) continue;
    const have = byId.get(n.id);
    if (!have) {
      out.push(n);
      byId.set(n.id, n);
      addedNotes++;
      continue;
    }
    const mine = commentsOf(have);
    const seen = new Set(mine.map((c) => c.id));
    const merged = [...mine];
    for (const c of commentsOf(n)) {
      if (!seen.has(c.id)) {
        merged.push(c);
        seen.add(c.id);
        addedComments++;
      }
    }
    if (merged.length !== mine.length) {
      have.comments = merged;
      have.text = merged[0]!.text;
    }
  }
  out.sort((a, b) => a.time - b.time);
  return { notes: out, addedNotes, addedComments };
}

/* A summary is free text, so a clash cannot be merged: an empty one here takes the
   backup's; one with text is left exactly as it is and reported. */
export function restoreSummary(existing: Summary | null, incoming: Summary): 'add' | 'same' | 'kept' {
  const have = existing?.text?.trim() ?? '';
  if (!have) return 'add';
  return have === incoming.text.trim() ? 'same' : 'kept';
}

/* Clips the backup has that this session does not, by id. */
export function newClips(existing: Clip[], incoming: Clip[]): Clip[] {
  const have = new Set(existing.map((c) => c.id));
  return incoming.filter((c) => c && c.id && typeof c.start === 'number' && typeof c.end === 'number' && !have.has(c.id)).map(plainClip);
}

/* Angles the backup has that this session does not, by id. */
export function newAngles<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const have = new Set(existing.map((a) => a.id));
  return incoming.filter((a) => a && typeof a.id === 'string' && !have.has(a.id));
}

/* The index with the backup's sessions this one lacks, newest first; none dropped. */
export function mergeLibraryEntries(library: LibraryEntry[], incoming: LibraryEntry[], keyFor: (k: string) => string): LibraryEntry[] {
  const known = new Set(library.map((e) => e.key));
  const out = [...library];
  for (const e of incoming) {
    if (!e?.key) continue;
    const k = keyFor(e.key);
    if (known.has(k)) continue;
    out.push({ ...e, key: k });
    known.add(k);
  }
  return out.sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0));
}

/** "2026-12-22-1830", for file names. */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
}

export function plural(n: number, one: string, many: string): string {
  return n + ' ' + (n === 1 ? one : many);
}

/** A file name that Windows accepts. */
export function safeFileName(s: string, fallback = 'notes'): string {
  return (
    String(s || '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '')
      .slice(0, 80) || fallback
  );
}
