/*
 * Reads a page's Markdown into a small tree the window draws as React elements, so no
 * HTML from a page is ever put into the window as HTML.
 *
 * It reads what Obsidian pages commonly hold: headings, paragraphs, lists (nested, and
 * task lists), quotes and callouts (> [!tip] Title), code, rules, tables, **bold**,
 * *italic*, ~~struck~~, ==highlight==, `code`, [[links|with aliases]], ![[embeds]] of
 * pictures, clips and other pages, [links](url), ![pictures](url) (a YouTube address is
 * a video), #tags, and frontmatter and %% comments %%, which are not shown. Anything it
 * doesn't know shows as text: nothing in a page is hidden or lost by this; the file
 * itself is only ever written as the coach typed it.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b' | 'i' | 's' | 'mark'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'wiki'; target: string; heading: string; alias: string }
  | { t: 'embed'; target: string; heading: string; size: string }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'img'; src: string; alt: string }
  | { t: 'tag'; v: string }
  | { t: 'br' };

export interface ListItem {
  /** null: not a task; else whether it's ticked */
  task: boolean | null;
  blocks: Block[];
}

export type Block =
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'callout'; kind: string; title: Inline[]; blocks: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' };

export interface Doc {
  /** the YAML block at the top, as written ('' if none) */
  frontmatter: string;
  blocks: Block[];
}

const INLINE = new RegExp(
  [
    '(?<code>`+)(?<codev>[\\s\\S]+?)\\k<code>',
    '!\\[\\[(?<embed>[^\\]\\n]+?)\\]\\]',
    '\\[\\[(?<wiki>[^\\]\\n]+?)\\]\\]',
    '!\\[(?<alt>[^\\]\\n]*)\\]\\((?<src>[^)\\s]+)(?:\\s+"[^"]*")?\\)',
    '\\[(?<ltext>[^\\]\\n]+)\\]\\((?<href>[^)\\s]+)(?:\\s+"[^"]*")?\\)',
    '\\*\\*(?<b1>[^\\n]+?)\\*\\*',
    '__(?<b2>[^\\n]+?)__',
    '~~(?<s>[^\\n]+?)~~',
    '==(?<mark>[^\\n]+?)==',
    '\\*(?<i1>[^*\\s](?:[^*\\n]*?[^*\\s])?)\\*',
    '(?<![A-Za-z0-9])_(?<i2>[^_\\s](?:[^_\\n]*?[^_\\s])?)_(?![A-Za-z0-9])',
    '(?<url>https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?\'"])',
    '(?<=^|\\s)#(?<tag>[A-Za-z_][\\w/-]*)',
    '(?<br> {2,}\\n|\\\\\\n)'
  ].join('|'),
  'g'
);

function splitTarget(raw: string): { target: string; heading: string; rest: string } {
  const [left, ...after] = raw.split('|');
  const rest = after.join('|').trim();
  const hash = left!.indexOf('#');
  const target = (hash < 0 ? left! : left!.slice(0, hash)).trim();
  const heading = hash < 0 ? '' : left!.slice(hash + 1).trim();
  return { target, heading, rest };
}

/** The inline parts of a run of text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === 'text') last.v += v;
    else out.push({ t: 'text', v });
  };
  let at = 0;
  /* its own copy: marks inside marks read their text with this same pattern */
  const re = new RegExp(INLINE.source, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const g = m.groups!;
    push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (g.code !== undefined) out.push({ t: 'code', v: g.codev!.replace(/^ (.*) $/s, '$1') });
    else if (g.embed !== undefined) {
      const { target, heading, rest } = splitTarget(g.embed);
      out.push({ t: 'embed', target, heading, size: rest });
    } else if (g.wiki !== undefined) {
      const { target, heading, rest } = splitTarget(g.wiki);
      out.push({ t: 'wiki', target, heading, alias: rest });
    } else if (g.src !== undefined) out.push({ t: 'img', src: g.src, alt: g.alt ?? '' });
    else if (g.href !== undefined) out.push({ t: 'link', href: g.href, c: parseInline(g.ltext!) });
    else if (g.b1 !== undefined || g.b2 !== undefined) out.push({ t: 'b', c: parseInline((g.b1 ?? g.b2)!) });
    else if (g.s !== undefined) out.push({ t: 's', c: parseInline(g.s) });
    else if (g.mark !== undefined) out.push({ t: 'mark', c: parseInline(g.mark) });
    else if (g.i1 !== undefined || g.i2 !== undefined) out.push({ t: 'i', c: parseInline((g.i1 ?? g.i2)!) });
    else if (g.url !== undefined) out.push({ t: 'link', href: g.url, c: [{ t: 'text', v: g.url }] });
    else if (g.tag !== undefined) out.push({ t: 'tag', v: g.tag });
    else if (g.br !== undefined) out.push({ t: 'br' });
  }
  push(text.slice(at));
  /* a single line break inside a paragraph shows as one, as in Obsidian's default */
  return out.flatMap((n) => {
    if (n.t !== 'text' || !n.v.includes('\n')) return [n];
    const parts: Inline[] = [];
    n.v.split('\n').forEach((v, i) => {
      if (i) parts.push({ t: 'br' });
      if (v) parts.push({ t: 'text', v });
    });
    return parts;
  });
}

const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])(?: +|$)(.*)$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;

function tableCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join('\n').trim()) });
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }
    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const close = new RegExp('^ {0,3}' + fence[1]![0] + '{' + fence[1]!.length + ',}\\s*$');
      const body: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push({ t: 'code', lang: fence[2] ?? '', v: body.join('\n') });
      continue;
    }
    const h = line.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      flush();
      blocks.push({ t: 'h', level: h[1]!.length, c: parseInline(h[2]!) });
      i++;
      continue;
    }
    if (/^ {0,3}([-*_])( *\1){2,}\s*$/.test(line) && !(para.length && /^ {0,3}-+\s*$/.test(line))) {
      flush();
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }
    /* a "Heading\n===" underline */
    if (para.length && /^ {0,3}(=+|-+)\s*$/.test(line)) {
      const level = line.trim()[0] === '=' ? 1 : 2;
      const text = para.join(' ').trim();
      para = [];
      blocks.push({ t: 'h', level, c: parseInline(text) });
      i++;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      flush();
      const inner: string[] = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i]!)) inner.push(lines[i++]!.replace(/^ {0,3}> ?/, ''));
      const callout = inner[0]?.match(/^\[!([\w-]+)\][+-]?\s*(.*)$/);
      if (callout) {
        const kind = callout[1]!.toLowerCase();
        const title = callout[2]!.trim() || kind[0]!.toUpperCase() + kind.slice(1);
        blocks.push({ t: 'callout', kind, title: parseInline(title), blocks: parseBlocks(inner.slice(1)) });
      } else blocks.push({ t: 'quote', blocks: parseBlocks(inner) });
      continue;
    }
    /* a table: a header row, then a |---|---| row */
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(lines[i + 1]!) && lines[i + 1]!.includes('-')) {
      flush();
      const head = tableCells(line).map(parseInline);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) rows.push(tableCells(lines[i++]!).map(parseInline));
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    const li = line.match(LIST_ITEM);
    if (li && (li[3] !== '' || !para.length)) {
      flush();
      const ordered = /\d/.test(li[2]!);
      const base = li[1]!.length;
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = lines[i]!.match(LIST_ITEM);
        if (!m || m[1]!.length !== base || /\d/.test(m[2]!) !== ordered) break;
        const indent = base + m[2]!.length + 1;
        const body = [m[3]!];
        i++;
        /* the item goes on while lines are indented under it, or blank before an indented one */
        while (i < lines.length) {
          const next = lines[i]!;
          if (!next.trim()) {
            const after = lines[i + 1];
            if (after !== undefined && after.trim() && after.match(/^ */)![0].length > base) {
              body.push('');
              i++;
              continue;
            }
            break;
          }
          const lead = next.match(/^ */)![0].length;
          if (lead > base) body.push(next.slice(Math.min(lead, indent)));
          else if (!LIST_ITEM.test(next) && !/^ {0,3}(#|>|```|~~~)/.test(next) && body[body.length - 1] !== '') body.push(next.trim());
          else break;
          i++;
        }
        const task = body[0]!.match(/^\[([ xX])\]\s+(.*)$/);
        if (task) body[0] = task[2]!;
        items.push({ task: task ? task[1] !== ' ' : null, blocks: parseBlocks(body) });
      }
      blocks.push({ t: 'list', ordered, start: ordered ? parseInt(li[2]!, 10) : 1, items });
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return blocks;
}

/** A page's text, read. */
export function parseMarkdown(text: string): Doc {
  let body = text.replace(/\r\n?/g, '\n');
  let frontmatter = '';
  const fm = body.match(/^---\n([\s\S]*?)\n---[ \t]*(\n|$)/);
  if (fm) {
    frontmatter = fm[1]!;
    body = body.slice(fm[0].length);
  }
  /* %% comments %% are Obsidian's: written, never shown */
  body = body.replace(/%%[\s\S]*?%%/g, '');
  return { frontmatter, blocks: parseBlocks(body.split('\n')) };
}

/**
 * A link or picture address as a file name: %20 and the like decoded, as Obsidian writes
 * them. A stray % (a page called "50%") is kept as it is rather than thrown on.
 */
export function decodeTarget(href: string): string {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
}

/** A picture address that names a file in the vault rather than a web address. */
export const isLocalSrc = (src: string) => !!src && !/^[a-z][a-z0-9+.-]*:/i.test(src);

/** Every ![[embed]] and ![picture](...) in a page, for fetching before it's drawn. */
export function embedsIn(doc: Doc): string[] {
  const out = new Set<string>();
  const inl = (list: Inline[]) => {
    for (const n of list) {
      if (n.t === 'embed') out.add(n.target);
      else if (n.t === 'img') {
        if (isLocalSrc(n.src)) out.add(decodeTarget(n.src));
      } else if ('c' in n) inl(n.c);
    }
  };
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.t === 'h' || b.t === 'p') inl(b.c);
      else if (b.t === 'quote') walk(b.blocks);
      else if (b.t === 'callout') {
        inl(b.title);
        walk(b.blocks);
      } else if (b.t === 'list') b.items.forEach((it) => walk(it.blocks));
      else if (b.t === 'table') [b.head, ...b.rows].forEach((r) => r.forEach(inl));
    }
  };
  walk(doc.blocks);
  return [...out].filter(Boolean);
}

/** The YouTube video id and start time of an address, or null if it isn't one. */
export function youTube(url: string): { id: string; start: number } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, '');
  let id = '';
  if (host === 'youtu.be') id = u.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v') ?? '';
    else {
      const m = u.pathname.match(/^\/(embed|shorts|live)\/([^/]+)/);
      if (m) id = m[2]!;
    }
  }
  if (!/^[\w-]{6,20}$/.test(id)) return null;
  const t = u.searchParams.get('t') ?? u.searchParams.get('start') ?? '';
  let start = 0;
  const hms = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (hms) start = (+(hms[1] ?? 0)) * 3600 + (+(hms[2] ?? 0)) * 60 + +(hms[3] ?? 0);
  return { id, start };
}

/** A media fragment's start and end, from "t=10,20" or "t=1:05". */
export function timeFragment(heading: string): { start: number; end: number | null } | null {
  const m = heading.match(/^t=([\d:.]+)(?:,([\d:.]+))?$/);
  if (!m) return null;
  const secs = (s: string) => s.split(':').reduce((acc, p) => acc * 60 + parseFloat(p || '0'), 0);
  return { start: secs(m[1]!), end: m[2] ? secs(m[2]) : null };
}

/** What kind of file an embed is, by its extension. */
export function embedKind(name: string): 'image' | 'video' | 'audio' | 'pdf' | 'page' | 'other' {
  const ext = (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase();
  if (!ext || ext === 'md') return 'page';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'ogv', 'mov', 'mkv', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac', 'webm'].includes(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  return 'other';
}
