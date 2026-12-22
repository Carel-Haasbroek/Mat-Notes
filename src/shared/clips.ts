/*
 * A session's clips: stretches of its timeline to cut out as their own videos.
 *
 * Kept the way Video Notes keeps them, one file per coach (clips.<coach>.json) merged on
 * read, with the same fields, so clips made in either app show in both. Mat Notes adds
 * one optional field, `angle`: which camera the clip is cut from. A clip without it is
 * cut from the session's own video, which is all Video Notes knows of.
 *
 * Start and end are session time, like notes; a clip from an angle is cut at
 * session time + that angle's offset.
 */
import { MAIN, type Angle } from './angles';
import { normaliseEdit, type ClipEdit } from './clipEdit';

export const CLIPS_PREFIX = 'vnotes:clips:';

export interface Clip {
  id: string;
  name: string;
  start: number;
  end: number;
  created?: number;
  edit?: ClipEdit;
  /** the angle it is cut from; absent for the session's own video */
  angle?: string;
  updated?: number;
  by?: string;
  [other: string]: unknown;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export function parseClips(raw: string | null): Clip[] {
  let v: unknown;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    return [];
  }
  const list = (v as { clips?: unknown } | null)?.clips;
  if (!Array.isArray(list)) return [];
  return list
    .filter((c): c is Clip => !!c && typeof c === 'object' && typeof (c as Clip).id === 'string' && Number.isFinite((c as Clip).start) && Number.isFinite((c as Clip).end))
    .map((c) => {
      const out: Clip = { ...c, name: String(c.name || 'Clip') };
      const e = normaliseEdit(c.edit);
      if (e) out.edit = e;
      else delete out.edit;
      return out;
    })
    .sort(byStart);
}

export const byStart = (a: Clip, b: Clip): number => a.start - b.start || (a.id < b.id ? -1 : 1);

/* The fields a clip has, and nothing a window added. `edit` and `angle` are there only
   when they say something, so an unedited clip of the main video is stored exactly as
   Video Notes would store it. Fields this version does not know are kept. */
export function plainClip(c: Clip): Clip {
  const { updated: _u, by: _b, edit, angle, ...rest } = c;
  const out: Clip = { ...rest, id: c.id, name: c.name, start: round3(c.start), end: round3(c.end), created: c.created || 0 };
  const e = normaliseEdit(edit);
  if (e) out.edit = e;
  if (angle && angle !== MAIN) out.angle = angle;
  return out;
}

/** The record set as the store takes it: what changed, and what was removed. */
export function clipsRecord(changed: Clip[], removed: string[] = []): string {
  return JSON.stringify({ clips: changed.map(plainClip), removed: { clips: removed } });
}

export function newClipId(now = Date.now()): string {
  return 'c' + now.toString(36) + Math.random().toString(36).slice(2, 6);
}

/** "12:03", "1:02:03" */
export function clock(t: number): string {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export const defaultClipName = (start: number, end: number): string => 'Clip ' + clock(start) + '–' + clock(end);

/** A new clip from two marks, whichever order they were set in; null if too short. */
export function clipFromMarks(a: number, b: number, angle: string, now = Date.now()): Clip | null {
  const start = round3(Math.max(0, Math.min(a, b)));
  const end = round3(Math.max(a, b));
  if (end - start < 0.1) return null;
  const c: Clip = { id: newClipId(now), name: defaultClipName(start, end), start, end, created: now };
  if (angle && angle !== MAIN) c.angle = angle;
  return c;
}

/** Moves one end to `t`, never past the other end. */
export function trimClip(c: Clip, which: 'start' | 'end', t: number): Clip {
  const v = round3(Math.max(0, t));
  if (which === 'start') return { ...c, start: Math.min(v, round3(c.end - 0.1)) };
  return { ...c, end: Math.max(v, round3(c.start + 0.1)) };
}

/** The angle a clip is cut from, if it still exists; otherwise the session's own video. */
export function clipAngle(c: Clip, angles: readonly Angle[]): Angle | null {
  if (!c.angle || c.angle === MAIN) return null;
  return angles.find((a) => a.id === c.angle) ?? null;
}

/*
 * What to hand the cutter: which file, and where in it. Null when the clip's video is not
 * a file on this computer (a YouTube angle, or a file that has not been found here).
 */
export function cutSpec(
  c: Clip,
  angles: readonly Angle[],
  main: { path: string; rotation: number } | null
): { src: string; start: number; end: number; rotation: number; angleLabel: string } | null {
  const a = clipAngle(c, angles);
  if (!a) return main ? { src: main.path, start: c.start, end: c.end, rotation: main.rotation, angleLabel: 'Main video' } : null;
  if (a.kind !== 'file' || !a.filePath) return null;
  const start = Math.max(0, c.start + a.offset);
  const end = c.end + a.offset;
  if (end <= start) return null;
  return { src: a.filePath, start: round3(start), end: round3(end), rotation: a.rotation ?? 0, angleLabel: a.label };
}

/* Where a cut clip goes. */
export type ClipPlace = 'vault' | 'systems' | 'folder';
