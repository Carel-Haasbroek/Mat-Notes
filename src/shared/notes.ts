/*
 * Notes: the moments coaches mark on a session, each with a drawing and a comment
 * thread. The shapes and rules are Video Notes' own (app.js), so the files stay
 * readable by both apps. Pure, so every rule here is unit-tested.
 */

export interface Point {
  x: number;
  y: number;
}

export type Shape =
  | { tool: 'pen'; color: string; size: number; points: Point[] }
  | { tool: 'arrow' | 'rect'; color: string; size: number; a: Point; b: Point };

export interface Comment {
  id: string;
  author: string;
  text: string;
  /** ms since 1970; 0 for comments read from notes older than threads */
  at: number;
}

export interface Note {
  id: string;
  /** seconds into the session */
  time: number;
  /** mirrors the first comment, for older builds, exports and tooltips */
  text?: string;
  author?: string;
  comments?: Comment[];
  shapes?: Shape[];
  /** the canvas the shapes were drawn on, so they scale to any size */
  canvasW?: number;
  canvasH?: number;
  /** a JPEG of the frame with the drawing on it (or the strokes on a dark card) */
  image?: string;
  /** an old transparent PNG of just the drawing, from a tool that no longer exists */
  overlayImage?: string;
  /** the camera angle the drawing was made on; none means the main video */
  angle?: string;
  /** what the moment was: "guard pass", "sweep", "mistake"… Older notes have none. */
  tags?: string[];
  at?: number;
  [other: string]: unknown;
}

/** a deleted note, kept aside in vnotes:trash:<key> */
export interface TrashRow {
  deleted: number;
  note: Note;
}

export const TRASH_PREFIX = 'vnotes:trash:';
export const TRASH_MAX = 50;
export const RATES = [1, 0.5, 0.25] as const;

/** The 12 pen colours. They never follow the theme: other coaches see the same marks. */
export const PEN_COLOURS: readonly { color: string; name: string }[] = [
  { color: '#ff2d78', name: 'Pink' },
  { color: '#ff4d4d', name: 'Red' },
  { color: '#ff8c1a', name: 'Orange' },
  { color: '#ffb020', name: 'Amber' },
  { color: '#ffe83d', name: 'Yellow' },
  { color: '#b6f542', name: 'Lime' },
  { color: '#3dff9e', name: 'Green' },
  { color: '#35c9ff', name: 'Cyan' },
  { color: '#4a7bff', name: 'Blue' },
  { color: '#a86bff', name: 'Violet' },
  { color: '#ffffff', name: 'White' },
  { color: '#121212', name: 'Black' }
];
export const PEN_SIZES: readonly { size: number; name: string }[] = [
  { size: 3, name: 'Thin' },
  { size: 6, name: 'Medium' },
  { size: 11, name: 'Thick' }
];

export function uid(now = Date.now(), random = Math.random): string {
  return now + '-' + random().toString(36).slice(2, 7);
}

export function parseNotes(raw: string | null): Note[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v.filter((n): n is Note => !!n && typeof n === 'object' && typeof (n as Note).time === 'number' && (n as Note).id !== undefined);
  } catch {
    return [];
  }
}

export function parseTrash(raw: string | null): TrashRow[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((r): r is TrashRow => !!r && typeof r === 'object' && !!(r as TrashRow).note) : [];
  } catch {
    return [];
  }
}

export const byTime = (a: Note, b: Note): number => a.time - b.time;

/* ---------- threads ---------- */

/*
 * A note's thread. Notes from before threads have `text` and no `comments`: they read
 * as one comment signed with the name taken at first run, and become a real thread only
 * when someone adds to them. Nothing is rewritten on load.
 */
export function commentsOf(note: Note, legacyAuthor = ''): Comment[] {
  if (Array.isArray(note.comments) && note.comments.length) return note.comments;
  const t = (note.text || '').trim();
  if (!t) return [];
  return [{ id: note.id + ':1', author: note.author || legacyAuthor || '', text: t, at: note.at || 0 }];
}

export const authorOf = (c: Comment | undefined): string => (c?.author || '').trim();

/** One line per comment, "Name: text", for places with room for a line. */
export function noteLines(note: Note, legacyAuthor = ''): string[] {
  return commentsOf(note, legacyAuthor).map((c) => (authorOf(c) ? authorOf(c) + ': ' + c.text : c.text));
}

/** The note with a comment added; null when the text is empty. */
export function withComment(note: Note, text: string, author: string, legacyAuthor = '', now = Date.now()): Note | null {
  const t = text.trim();
  if (!t) return null;
  const list = [...commentsOf(note, legacyAuthor), { id: uid(now), author, text: t, at: now }];
  return { ...note, comments: list, text: list[0]!.text, author: note.author || authorOf(list[0]) };
}

export function withoutComment(note: Note, commentId: string, legacyAuthor = ''): Note {
  const list = commentsOf(note, legacyAuthor).filter((c) => c.id !== commentId);
  return { ...note, comments: list, text: list[0]?.text ?? '', author: list.length ? authorOf(list[0]) : '' };
}

/** A new note at a moment, its text becoming the thread's first comment. */
export function makeNote(time: number, text: string, author: string, drawing: Pick<Note, 'shapes' | 'canvasW' | 'canvasH' | 'image' | 'angle'>, now = Date.now()): Note {
  const first = text.trim();
  return {
    id: uid(now),
    time,
    text: first,
    author: first ? author : '',
    comments: first ? [{ id: uid(now), author, text: first, at: now }] : [],
    ...drawing
  };
}

/* ---------- playback ---------- */

/*
 * Which notes a sync puts on screen. Playback is sampled every 150-250 ms, so a short
 * hold can't be found by asking "is the playhead inside the window": look for the note
 * the playhead CROSSED, and let a timer decide how long it stays. A seek is a
 * deliberate "show me this one", so it shows notes just behind the playhead.
 */
export function triggeredNotes(notes: Note[], time: number, prev: number, isSeek: boolean, hold: number): Note[] {
  if (isSeek) {
    const reach = Math.max(hold, 0.5);
    return notes.filter((n) => time >= n.time - 0.05 && time <= n.time + reach);
  }
  return notes.filter((n) => prev < n.time && n.time <= time);
}

/** The earliest note crossed between two ticks, or null. */
export function firstCrossed(notes: Note[], prev: number, t: number): number | null {
  let hit: number | null = null;
  for (const n of notes) if (prev < n.time && n.time <= t && (hit === null || n.time < hit)) hit = n.time;
  return hit;
}

/*
 * Where playback should stop on this tick, if anywhere: the first note crossed when
 * pausing at notes, or the target of "play to next note", whichever comes first.
 */
export function stopAt(notes: Note[], prev: number, t: number, autoPause: boolean, playTarget: number | null): number | null {
  let target = autoPause ? firstCrossed(notes, prev, t) : null;
  if (playTarget !== null && t >= playTarget) target = target === null ? playTarget : Math.min(target, playTarget);
  return target;
}

/** The next note after now (with a little slack, so N from a note moves on). */
export function nextNoteAfter(notes: Note[], now: number): number | null {
  let next: number | null = null;
  for (const n of notes) if (n.time > now + 0.05 && (next === null || n.time < next)) next = n.time;
  return next;
}

/** The note the strip under the video shows: the latest one at or before now. */
export function noteAt(notes: Note[], time: number): Note | null {
  let hit: Note | null = null;
  for (const n of notes) if (n.time <= time + 0.05 && (hit === null || n.time > hit.time)) hit = n;
  return hit;
}

/** A deleted note goes to the front of the trash, which keeps the newest 50. */
export function addToTrash(trash: TrashRow[], note: Note, now = Date.now()): TrashRow[] {
  return [{ deleted: now, note }, ...trash].slice(0, TRASH_MAX);
}

/* ---------- tags: what a moment was, counted across sessions ---------- */

export const TAG_MAX = 40;

/** A tag as it is kept: trimmed, single spaces, no # in front, at most 40 characters. */
export function cleanTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, TAG_MAX);
}

/** The note's tags, cleaned and without repeats (case ignored); anything odd is skipped. */
export function tagsOf(note: Note): string[] {
  if (!Array.isArray(note.tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of note.tags) {
    if (typeof t !== 'string') continue;
    const c = cleanTag(t);
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    out.push(c);
  }
  return out;
}

/** The note with the tag added; the same note if it is empty or already there. */
export function withTag(note: Note, raw: string): Note {
  const tag = cleanTag(raw);
  const now = tagsOf(note);
  if (!tag || now.some((t) => t.toLowerCase() === tag.toLowerCase())) return note;
  return { ...note, tags: [...now, tag] };
}

export function withoutTag(note: Note, tag: string): Note {
  const rest = tagsOf(note).filter((t) => t.toLowerCase() !== tag.toLowerCase());
  const { tags: _old, ...others } = note;
  return rest.length ? { ...others, tags: rest } : (others as Note);
}

/** How many notes carry each tag, most first, then A–Z; spelt as first seen. */
export function tagCounts(notes: Note[]): { tag: string; count: number }[] {
  const by = new Map<string, { tag: string; count: number }>();
  for (const n of notes)
    for (const t of tagsOf(n)) {
      const k = t.toLowerCase();
      const row = by.get(k) ?? { tag: t, count: 0 };
      row.count++;
      by.set(k, row);
    }
  return [...by.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export const hasTag = (note: Note, tag: string): boolean => tagsOf(note).some((t) => t.toLowerCase() === tag.toLowerCase());
