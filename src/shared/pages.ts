/*
 * Pages: one markdown file per position or technique, in the Systems folder, which is
 * also an Obsidian vault. A page's title is its file name, as in Obsidian, so "Kimura"
 * is Pages/Kimura.md and [[Kimura]] links to it from anywhere.
 *
 * Pure code: both the main process and the window use it.
 */

/** Where new pages and maps go inside the Systems folder. Existing ones can be anywhere. */
export const PAGES_DIR = 'Pages';
export const MAPS_DIR = 'Maps';

/*
 * Characters a page title can't hold. Windows refuses \ / : * ? " < > | in file names,
 * and Obsidian refuses # ^ [ ] | in a name a link can reach.
 */
const BAD = /[\\/:*?"<>|#^[\]]/g;

/**
 * A title as a file can hold it: refused characters become spaces, spaces are
 * collapsed, and leading dots and trailing dots or spaces go (Windows drops those).
 * Empty if nothing usable is left.
 */
export function cleanTitle(title: string): string {
  return title
    .replace(BAD, ' ')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 120)
    .trim();
}

/* Names Windows keeps for devices, which can't be file names even with an extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Why a title can't be used, or null if it can. */
export function titleProblem(title: string): string | null {
  const t = cleanTitle(title);
  if (!t) return 'Give it a name.';
  if (RESERVED.test(t)) return '“' + t + '” is a name Windows keeps for itself.';
  if (t !== title.trim()) return 'A name can’t hold \\ / : * ? " < > | # ^ [ or ].';
  return null;
}

/** "Pages/Kimura.md" → "Kimura"; a map's name the same way from "Maps/Side control.canvas". */
export function titleOf(rel: string): string {
  const base = rel.split('/').pop() ?? rel;
  return base.replace(/\.(md|canvas)$/i, '');
}

export const pagePath = (title: string) => PAGES_DIR + '/' + cleanTitle(title) + '.md';
export const mapPath = (name: string) => MAPS_DIR + '/' + cleanTitle(name) + '.canvas';

/*
 * Matching is by title, ignoring case, as Obsidian does on Windows. One collator for all
 * calls: localeCompare with options builds a new one each time, which made a big vault's
 * backlinks take seconds.
 */
const collator = new Intl.Collator(undefined, { sensitivity: 'accent' });
export const sameTitle = (a: string, b: string) => collator.compare(a, b) === 0;

const fold = (s: string) => s.normalize('NFC').toLowerCase();

/**
 * A resolver over one list of pages, for resolving many links at once: the page a link or
 * a title means, as resolvePage says, looked up rather than searched for.
 */
export function pageResolver(pages: readonly string[]): (target: string) => string | null {
  const byTitle = new Map<string, string[]>();
  const byPath = new Map<string, string[]>();
  for (const p of pages) {
    const t = fold(titleOf(p));
    const k = fold(p.replace(/\.md$/i, ''));
    (byTitle.get(t) ?? byTitle.set(t, []).get(t)!).push(p);
    (byPath.get(k) ?? byPath.set(k, []).get(k)!).push(p);
  }
  for (const hits of byTitle.values()) hits.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  return (target) => {
    const t = target.replace(/\.md$/i, '').replace(/\\/g, '/');
    if (t.includes('/')) return (byPath.get(fold(t)) ?? []).find((p) => sameTitle(p.replace(/\.md$/i, ''), t)) ?? null;
    return (byTitle.get(fold(t)) ?? []).find((p) => sameTitle(titleOf(p), t)) ?? null;
  };
}

/**
 * The page a link or a title means, among the vault's pages: the one whose path matches
 * when the link gives a path, else the one with that file name, preferring the shortest
 * path, as Obsidian resolves [[Kimura]].
 */
export function resolvePage(target: string, pages: readonly string[]): string | null {
  const t = target.replace(/\.md$/i, '').replace(/\\/g, '/');
  if (t.includes('/')) return pages.find((p) => sameTitle(p.replace(/\.md$/i, ''), t)) ?? null;
  const hits = pages.filter((p) => sameTitle(titleOf(p), t));
  hits.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  return hits[0] ?? null;
}

/**
 * The pages a page's text links to, as written: [[Kimura]], [[Kimura|the kimura]],
 * [[Kimura#Grips]] and ![[Kimura]] all give "Kimura". Links inside code are skipped.
 */
export function linksIn(markdown: string): string[] {
  const text = markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const out: string[] = [];
  for (const m of text.matchAll(/!?\[\[([^\]\n]+?)\]\]/g)) {
    const target = m[1]!.split('|')[0]!.split('#')[0]!.trim();
    if (target && !out.includes(target)) out.push(target);
  }
  return out;
}

/** A new page holds nothing yet: Obsidian shows the file name as its title. */
export const NEW_PAGE_TEXT = '';
