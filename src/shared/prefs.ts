/*
 * This machine's preferences, stored under the key Video Notes used ('vnotes:prefs',
 * which the main process keeps in userData/prefs.json, never in a vault).
 *
 * The file is shared in shape with Video Notes, so it is read leniently and written by
 * merging: fields Mat Notes does not use yet (hold time, volume, download folder...)
 * are carried through untouched rather than dropped.
 */

export const PREFS_KEY = 'vnotes:prefs';

export interface Prefs {
  /** the name comments are signed with; '' until the first-run prompt is answered */
  userName: string;
  /** a few random characters, so two coaches with one name still get a file each */
  authorId: string;
  /** notes that predate authorship belong to this name (Video Notes' rule, kept) */
  legacyAuthor: string;
  /** a THEMES id; '' is the default, Calm dark */
  theme: string;
  /** the vault the session list shows; '' is all vaults */
  vaultView: string;
  /** seconds a note's drawing stays over playback once reached */
  overlayHold: number;
  /** stop playback whenever a note's moment is reached */
  autoPause: boolean;
  /** the note strip under the video, open or collapsed */
  notePanelOpen: boolean;
  /** the player controls, open or collapsed */
  hudOpen: boolean;
  /** 0..1 */
  volume: number;
  muted: boolean;
  /** where downloaded videos go; '' means the computer's Videos folder (Video Notes' name) */
  downloadDir: string;
  /** where cut clips go: the vault's Clips folder, the Systems attachments, or a folder */
  clipPlace: 'vault' | 'systems' | 'folder';
  /** the folder, when clipPlace is 'folder' */
  clipFolder: string;
  /**
   * session key -> a downloaded copy of its video on this computer, for cutting clips.
   * Kept here, not in the shared session list, because the path only means something
   * on this machine.
   */
  localCopies: Record<string, string>;
  /** a release the person said "not now" to; that version is not offered again */
  dismissedUpdate: string;
  /** when a whole vault was last backed up from this computer, ms; 0 if never */
  lastBackup: number;
  /** remind about a backup after this many days; 0 never reminds */
  backupRemindDays: number;
  /** when this computer first ran Mat Notes, ms; the reminder waits that long for a first backup */
  firstSeen: number;
  /** folders open in the Systems tree, by "vault id|folder path" */
  treeOpen: Record<string, boolean>;
}

export const HOLD_MIN = 0.01;
export const HOLD_MAX = 2;
export const clampHold = (v: number): number => Math.min(HOLD_MAX, Math.max(HOLD_MIN, Number.isFinite(v) ? v : 1));

export interface Theme {
  id: string;
  name: string;
  /** background, primary and secondary, for the chip in Settings */
  swatch: [string, string, string];
}

/**
 * The looks: Calm dark first (the default), then the eight from Video Notes in its order,
 * Neo retro among them under its own id now. The pen colours are never themed.
 */
export const THEMES: readonly Theme[] = [
  { id: '', name: 'Calm dark', swatch: ['#16181d', '#d48ca6', '#7fb5b0'] },
  { id: 'neo', name: 'Neo retro', swatch: ['#171326', '#e8689f', '#6fcfc8'] },
  { id: 'dos', name: 'MS-DOS', swatch: ['#000000', '#33ff33', '#1f7a1f'] },
  { id: 'win95', name: 'Windows 95', swatch: ['#008080', '#c0c0c0', '#000080'] },
  { id: 'amber', name: 'Amber CRT', swatch: ['#0d0700', '#ffb000', '#7a4a11'] },
  { id: 'gameboy', name: 'Game Boy', swatch: ['#9bbc0f', '#306230', '#0f380f'] },
  { id: 'blueprint', name: 'Blueprint', swatch: ['#0d2b58', '#ffffff', '#9fd3ff'] },
  { id: 'paper', name: 'Paper', swatch: ['#f4f1ea', '#b5341f', '#2f6f5e'] },
  { id: 'vapor', name: 'Vaporwave', swatch: ['#2b1055', '#ff8ad8', '#7ef0e0'] }
];

export const NAME_MAX = 40;

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function boolMap(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (v && typeof v === 'object' && !Array.isArray(v))
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (x === true) out[k] = true;
  return out;
}

function stringMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object' && !Array.isArray(v))
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === 'string' && x) out[k] = x;
  return out;
}

/** A fresh install id, as Video Notes made them: four base-36 characters. */
export function newAuthorId(random: () => number = Math.random): string {
  let s = '';
  while (s.length < 4) s += random().toString(36).slice(2);
  return s.slice(0, 4);
}

/*
 * Reads the stored text. Returns the typed preferences and the whole stored object,
 * which is what a save merges into. Anything unreadable is a fresh start, not an error.
 */
export function parsePrefs(raw: string | null, random?: () => number): { prefs: Prefs; stored: Record<string, unknown>; changed: boolean } {
  let stored: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) stored = v as Record<string, unknown>;
  } catch {
    stored = {};
  }
  const theme = text(stored.theme);
  const prefs: Prefs = {
    userName: text(stored.userName).slice(0, NAME_MAX),
    authorId: text(stored.authorId) || newAuthorId(random),
    legacyAuthor: text(stored.legacyAuthor),
    theme: THEMES.some((t) => t.id === theme) ? theme : '',
    vaultView: text(stored.vaultView),
    /* the player's settings, read the way Video Notes reads them */
    overlayHold: typeof stored.overlayHold === 'number' ? clampHold(stored.overlayHold) : 1,
    autoPause: !!stored.autoPause,
    notePanelOpen: stored.notePanelOpen !== false,
    hudOpen: stored.hudOpen !== false,
    volume: typeof stored.volume === 'number' ? Math.min(1, Math.max(0, stored.volume)) : 1,
    muted: !!stored.muted,
    downloadDir: text(stored.downloadDir),
    clipPlace: stored.clipPlace === 'systems' || stored.clipPlace === 'folder' ? stored.clipPlace : 'vault',
    clipFolder: text(stored.clipFolder),
    localCopies: stringMap(stored.localCopies),
    dismissedUpdate: text(stored.dismissedUpdate),
    lastBackup: typeof stored.lastBackup === 'number' && stored.lastBackup > 0 ? stored.lastBackup : 0,
    backupRemindDays:
      typeof stored.backupRemindDays === 'number' && stored.backupRemindDays >= 0 ? Math.min(365, Math.round(stored.backupRemindDays)) : 30,
    treeOpen: boolMap(stored.treeOpen),
    firstSeen: typeof stored.firstSeen === 'number' && stored.firstSeen > 0 ? stored.firstSeen : Date.now()
  };
  /* a new install id (or first-run time) has to be saved at once, or the next start would make another */
  return { prefs, stored, changed: prefs.authorId !== stored.authorId || prefs.firstSeen !== stored.firstSeen };
}

/** The stored object with these preferences written over it; everything else is kept. */
export function mergePrefs(stored: Record<string, unknown>, prefs: Prefs): Record<string, unknown> {
  return { ...stored, ...prefs };
}

/*
 * The name in this coach's file names inside a shared session folder: notes.<this>.json.
 * The name keeps the folder readable; the install id gives two coaches with the same
 * name a file each. Identical to Video Notes' sendAuthor, so a coach moving across
 * keeps writing the files they already have.
 */
export function authorFile(userName: string, authorId: string): string {
  const who =
    (userName || 'me')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'me';
  return who + '-' + (authorId || '0000');
}

/** Days since the last whole-vault backup if a reminder is due, else null. -1 means never. */
export function backupDue(p: Pick<Prefs, 'lastBackup' | 'backupRemindDays' | 'firstSeen'>, now = Date.now()): number | null {
  if (!p.backupRemindDays) return null;
  const day = 86_400_000;
  if (!p.lastBackup) return now - p.firstSeen >= p.backupRemindDays * day ? -1 : null;
  const days = Math.floor((now - p.lastBackup) / day);
  return days >= p.backupRemindDays ? days : null;
}
