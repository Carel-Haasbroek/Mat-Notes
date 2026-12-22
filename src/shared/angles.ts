/*
 * Synced camera angles. A session keeps one timeline, set by its main video. Each extra
 * angle stores how far it is shifted from that timeline:
 *
 *   angle time = session time + offset
 *
 * so an angle that started filming 3 s before the main camera has offset +3. Angles are
 * kept like clips: one file per coach, angles.<coach>.json, merged on read. The main
 * video stays where it always was, so an old session needs no change.
 */
import type { Note } from './notes';

export const ANGLES_PREFIX = 'vnotes:angles:';
/** the id notes and the player use for the session's own video */
export const MAIN = 'main';
/** one frame, for nudging; most footage is 25 to 30 frames a second */
export const FRAME = 1 / 30;

export interface Angle {
  id: string;
  label: string;
  kind: 'file' | 'youtube';
  /** file angles: the file as it was on the computer that added it */
  fileName?: string;
  size?: number;
  filePath?: string;
  /** YouTube angles */
  videoId?: string;
  url?: string;
  /** seconds: angle time = session time + offset */
  offset: number;
  /** quarter turns, in degrees, like the main video's */
  rotation?: number;
  created?: number;
  updated?: number;
  by?: string;
}

export function parseAngles(raw: string | null): Angle[] {
  let v: unknown;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    return [];
  }
  const list = (v as { angles?: unknown } | null)?.angles;
  if (!Array.isArray(list)) return [];
  return list
    .filter((a): a is Angle => !!a && typeof a === 'object' && typeof (a as Angle).id === 'string' && ((a as Angle).kind === 'file' || (a as Angle).kind === 'youtube'))
    .map((a) => ({ ...a, label: String(a.label || 'Angle'), offset: Number.isFinite(a.offset) ? a.offset : 0 }))
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0) || a.id.localeCompare(b.id));
}

/** The record set as the store takes it: what is kept, and what was removed. */
export function anglesRecord(angles: Angle[], removed: string[] = []): string {
  return JSON.stringify({ angles, removed: { angles: removed } });
}

export function newAngleId(now = Date.now()): string {
  return 'a' + now.toString(36) + Math.random().toString(36).slice(2, 6);
}

/** "Angle 2", "Angle 3"…: the main video is angle 1. */
export function nextLabel(angles: Angle[]): string {
  const used = new Set(angles.map((a) => a.label.toLowerCase()));
  for (let n = 2; ; n++) if (!used.has('angle ' + n)) return 'Angle ' + n;
}

export const angleTime = (sessionTime: number, offset: number): number => sessionTime + offset;

/** Marking one moment in the main video and in an angle gives the angle's offset. */
export const offsetFromMarks = (sessionTime: number, angleTimeAtMark: number): number => round3(angleTimeAtMark - sessionTime);

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export type RangeStatus = 'on' | 'before' | 'after';

/** Has the angle started, or ended, at this moment? A length of 0 is not known yet. */
export function rangeStatus(sessionTime: number, offset: number, duration: number): RangeStatus {
  const a = angleTime(sessionTime, offset);
  if (a < 0) return 'before';
  if (duration > 0 && a > duration - 0.05) return 'after';
  return 'on';
}

/* YouTube reports its clock coarsely and seeks slowly, so it is held to a looser line */
export function driftLimit(kind: 'file' | 'youtube'): number {
  return kind === 'youtube' ? 0.3 : 0.1;
}

export function needsResync(actual: number, expected: number, kind: 'file' | 'youtube'): boolean {
  return Math.abs(actual - expected) > driftLimit(kind);
}

/** "+1.25 s", "−0.40 s", "0 s" */
export function fmtOffset(offset: number): string {
  if (Math.abs(offset) < 0.0005) return '0 s';
  return (offset > 0 ? '+' : '−') + Math.abs(offset).toFixed(2) + ' s';
}

/*
 * Which angle a note's drawing belongs to. A note without one was drawn on the main
 * video; so was one whose angle has since been removed, which falls back to the main
 * video rather than vanishing.
 */
export function noteAngle(note: Note, angleIds: ReadonlySet<string>): string {
  const a = note.angle;
  return a && angleIds.has(a) ? a : MAIN;
}

export function drawnOn(note: Note, lead: string, angleIds: ReadonlySet<string>): boolean {
  return noteAngle(note, angleIds) === lead;
}
