/*
 * Help, kept true by construction: the keyboard shortcuts here are the ones the key
 * handlers test against (isKey), so a key cannot work without being listed, or be listed
 * without working. Each tool and sub-tab has a line, and a unit test fails when a tab in
 * tools.ts has none.
 */
import { TOOLS, type ToolId } from './tools';

export interface Shortcut {
  /** what the handlers ask for, e.g. isKey(e, 'review.play') */
  id: string;
  /** every key combination that does it: 'Space', 'ArrowLeft', 'N', 'Ctrl+Shift+Z', 'F1' */
  keys: readonly string[];
  what: string;
  /** where it works: a tool, a 'tool/tab', or 'app' for everywhere */
  where: string;
}

export const SHORTCUTS = [
  { id: 'app.help', keys: ['F1'], what: 'Open this help', where: 'app' },
  { id: 'app.close', keys: ['Escape'], what: 'Close a dialog or menu', where: 'app' },

  { id: 'review.play', keys: ['Space'], what: 'Play or pause', where: 'review/review' },
  { id: 'review.back', keys: ['ArrowLeft'], what: 'Back 5 seconds', where: 'review/review' },
  { id: 'review.forward', keys: ['ArrowRight'], what: 'Forward 5 seconds', where: 'review/review' },
  { id: 'review.nextNote', keys: ['N'], what: 'Play on to the next note', where: 'review/review' },
  { id: 'review.mute', keys: ['M'], what: 'Sound on or off', where: 'review/review' },
  { id: 'review.rotate', keys: ['R'], what: 'Turn the video a quarter', where: 'review/review' },
  { id: 'review.undo', keys: ['Ctrl+Z'], what: 'Undo the last pen stroke while drawing', where: 'review/review' },
  { id: 'review.hide', keys: ['Escape'], what: 'Hide the drawing over the video', where: 'review/review' },

  { id: 'clipper.in', keys: ['I'], what: 'Mark where a clip starts', where: 'editor/clipper' },
  { id: 'clipper.out', keys: ['O'], what: 'Mark where a clip ends', where: 'editor/clipper' },
  { id: 'clipper.play', keys: ['Space'], what: 'Play or pause', where: 'editor/clipper' },

  { id: 'tree.down', keys: ['ArrowDown'], what: 'Next item in the list', where: 'recap/pages' },
  { id: 'tree.up', keys: ['ArrowUp'], what: 'Previous item in the list', where: 'recap/pages' },
  { id: 'tree.open', keys: ['ArrowRight'], what: 'Open a folder', where: 'recap/pages' },
  { id: 'tree.close', keys: ['ArrowLeft'], what: 'Close a folder (or go up to it)', where: 'recap/pages' },
  { id: 'tree.choose', keys: ['Enter'], what: 'Open the file, or open or close the folder', where: 'recap/pages' },
  { id: 'tree.rename', keys: ['F2'], what: 'Rename', where: 'recap/pages' },
  { id: 'tree.bin', keys: ['Delete'], what: 'Move to the bin (it can be undone)', where: 'recap/pages' },

  { id: 'map.undo', keys: ['Ctrl+Z'], what: 'Undo', where: 'recap/editor' },
  { id: 'map.redo', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], what: 'Redo', where: 'recap/editor' },
  { id: 'map.group', keys: ['Ctrl+G'], what: 'Group the selected boxes', where: 'recap/editor' },
  { id: 'map.duplicate', keys: ['Ctrl+D'], what: 'Duplicate the selected boxes', where: 'recap/editor' },
  { id: 'map.delete', keys: ['Delete', 'Backspace'], what: 'Remove what is selected', where: 'recap/editor' }
] as const satisfies readonly Shortcut[];

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

/** The part of a KeyboardEvent the test needs, so it runs without a DOM. */
export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

function matches(combo: string, e: KeyLike): boolean {
  const parts = combo.split('+');
  const key = parts.pop()!;
  const ctrl = parts.includes('Ctrl');
  const shift = parts.includes('Shift');
  const alt = parts.includes('Alt');
  if (ctrl !== (e.ctrlKey || e.metaKey) || alt !== e.altKey) return false;
  /* Shift must be down when named; a plain letter works with or without it, a Ctrl one without */
  if (shift && !e.shiftKey) return false;
  if (!shift && ctrl && e.shiftKey) return false;
  if (key === 'Space') return e.code === 'Space' || e.key === ' ';
  if (key.length === 1) return e.key.toLowerCase() === key.toLowerCase();
  return e.key === key;
}

/** true when the event is one of the shortcut's key combinations */
export function isKey(e: KeyLike, id: ShortcutId): boolean {
  const s = SHORTCUTS.find((x) => x.id === id);
  return !!s && s.keys.some((k) => matches(k, e));
}

/** A line for each tool and each of its sub-tabs, keyed 'tool' and 'tool/tab'. */
export const TOOL_HELP: Record<string, string> = {
  review: 'Match review follows an athlete over time: watch sessions, draw on the frame and keep notes on each moment.',
  'review/sessions':
    'Every session, in folders. A folder is usually the athlete: open its timeline to see their sessions by date and how often each tag came up.',
  'review/review': 'Watch a session, add a note at any moment, draw on the frame and tag the note (guard pass, sweep, mistake…).',
  'review/summary': 'What the session came to: the notes in order, by tag, and the summary text.',

  recap: 'The Recap tool is for study after class: system maps whose boxes are technique pages, kept as plain files Obsidian can open.',
  'recap/maps': 'Your system maps. Open one to study it, or start a new one.',
  'recap/editor': 'Build a map: add technique boxes, draw arrows for what leads where, label them, group boxes and set the teaching steps.',
  'recap/study': 'Tap a box to light up what leads to it and where it goes, read its page beside the map, and play the steps in order.',
  'recap/pages': 'Everything in the Systems folder as a tree, like Obsidian: pages, maps, pictures and clips. Folders fold; right-click for more.',
  'recap/graph': 'How the pages link to each other, drawn as a web.',

  editor: 'The Video editor finds, cuts and downloads video to share with students.',
  'editor/clips': 'The videos on this computer: sessions with their video here, downloads and saved clips. Play, rename, open or put in the bin.',
  'editor/clipper': 'Mark where each clip starts and ends, turn, crop, slow it down, and save it as a video.',
  'editor/download': 'Download a YouTube video into a folder of your choice, then cut clips from it or open it as a session.'
};

/** Every place that should have a help line: each tool and each of its sub-tabs. */
export function helpPlaces(): string[] {
  const out: string[] = [];
  for (const t of TOOLS) {
    out.push(t.id);
    for (const tab of t.tabs) out.push(t.id + '/' + tab.id);
  }
  return out;
}

/** The shortcuts for one tool, or 'app' for those that work everywhere. */
export function shortcutsFor(where: ToolId | 'app'): Shortcut[] {
  return SHORTCUTS.filter((s) => s.where === where || s.where.startsWith(where + '/'));
}
