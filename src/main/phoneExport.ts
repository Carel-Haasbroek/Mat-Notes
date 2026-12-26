/*
 * A map and its pages as one HTML file for a phone: the map drawn as a picture whose
 * boxes open their pages, each page with its text and pictures, and the coach's steps
 * in order. No scripts, nothing fetched: it opens offline in any phone browser, from a
 * chat, a mail or a Drive folder.
 *
 * Everything from the vault is escaped; links go only to http(s) addresses or to the
 * pages inside the file.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { colorValue, lineOf, pagesOnMap, shapeOf, shapePath, type Canvas, type CanvasNode, type Side } from '../shared/canvas.ts';
import { facingSides } from '../shared/mapEdits.ts';
import { decodeTarget, embedKind, parseMarkdown, youTube, type Block, type Inline } from '../shared/markdown.ts';
import { resolvePage, titleOf } from '../shared/pages.ts';
import { Systems } from './systems.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* the largest picture taken into the file, and the most in all */
const PICTURE_MAX = 8 * 1024 * 1024;
const PICTURES_TOTAL = 60 * 1024 * 1024;

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif' };

export interface PhoneExport {
  html: string;
  pages: number;
  pictures: number;
  /** pictures or clips left out (clips always are: too big for one file) */
  leftOut: string[];
}

function sidePoint(n: CanvasNode, side: Side): { x: number; y: number } {
  if (side === 'top') return { x: n.x + n.width / 2, y: n.y };
  if (side === 'bottom') return { x: n.x + n.width / 2, y: n.y + n.height };
  if (side === 'left') return { x: n.x, y: n.y + n.height / 2 };
  return { x: n.x + n.width, y: n.y + n.height / 2 };
}

export function buildPhoneExport(sys: Systems, rel: string): PhoneExport {
  const { canvas } = sys.readMap(rel);
  const title = titleOf(rel);
  const files = sys.allFiles();
  const pageFiles = files.filter((f) => /\.md$/i.test(f));
  const leftOut: string[] = [];
  let pictureBytes = 0;
  let pictures = 0;

  /* the pages in the file: each page box's page, once */
  const ids = new Map<string, string>();
  for (const p of pagesOnMap(canvas)) {
    const real = resolvePage(p, pageFiles) ?? (files.includes(p) ? p : null);
    if (real && !ids.has(real)) ids.set(real, 'p' + (ids.size + 1));
  }
  const idOf = (target: string) => {
    const real = resolvePage(target, pageFiles);
    return real ? ids.get(real) : undefined;
  };

  const picture = (name: string): string | null => {
    const file = sys.resolveFile(name, files);
    if (!file) return null;
    const ext = (file.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
    if (!MIME[ext]) return null;
    const size = fs.statSync(sys.full(file)).size;
    if (size > PICTURE_MAX || pictureBytes + size > PICTURES_TOTAL) {
      leftOut.push(name);
      return null;
    }
    pictureBytes += size;
    pictures++;
    return 'data:' + MIME[ext] + ';base64,' + fs.readFileSync(sys.full(file)).toString('base64');
  };

  /* ---------- a page's Markdown as HTML ---------- */
  const inl = (list: Inline[]): string =>
    list
      .map((n) => {
        switch (n.t) {
          case 'text':
            return esc(n.v);
          case 'br':
            return '<br>';
          case 'code':
            return '<code>' + esc(n.v) + '</code>';
          case 'b':
            return '<strong>' + inl(n.c) + '</strong>';
          case 'i':
            return '<em>' + inl(n.c) + '</em>';
          case 's':
            return '<s>' + inl(n.c) + '</s>';
          case 'mark':
            return '<mark>' + inl(n.c) + '</mark>';
          case 'tag':
            return '<span class="tag">#' + esc(n.v) + '</span>';
          case 'wiki': {
            const label = esc(n.alias || n.target);
            const id = idOf(n.target);
            return id ? '<a href="#' + id + '">' + label + '</a>' : '<span class="nolink">' + label + '</span>';
          }
          case 'embed': {
            const kind = embedKind(n.target);
            if (kind === 'image') {
              const src = picture(n.target);
              const w = n.size.match(/^(\d{1,4})/)?.[1];
              return src ? '<img src="' + src + '" alt="' + esc(n.target) + '"' + (w ? ' style="width:' + w + 'px"' : '') + '>' : '<span class="nolink">[' + esc(n.target) + ']</span>';
            }
            if (kind === 'page') {
              const id = idOf(n.target);
              return id ? '<a class="embed" href="#' + id + '">' + esc(n.target) + '</a>' : '<span class="nolink">' + esc(n.target) + '</span>';
            }
            leftOut.push(n.target);
            return '<span class="nolink">[' + (kind === 'video' ? 'clip: ' : '') + esc(n.target) + ' — in the app]</span>';
          }
          case 'img': {
            const yt = youTube(n.src);
            if (yt) return '<a class="yt" href="https://www.youtube.com/watch?v=' + esc(yt.id) + (yt.start ? '&amp;t=' + yt.start : '') + '">▶ Watch on YouTube</a>';
            if (/^https?:\/\//i.test(n.src)) return '<a href="' + esc(n.src) + '">' + esc(n.alt || 'picture') + '</a>';
            const src = picture(decodeTarget(n.src));
            return src ? '<img src="' + src + '" alt="' + esc(n.alt) + '">' : '';
          }
          case 'link':
            if (/^https?:\/\//i.test(n.href)) return '<a href="' + esc(n.href) + '">' + inl(n.c) + '</a>';
            {
              const id = idOf(decodeTarget(n.href).replace(/\.md$/i, ''));
              return id ? '<a href="#' + id + '">' + inl(n.c) + '</a>' : inl(n.c);
            }
        }
      })
      .join('');
  const blocks = (bs: Block[]): string =>
    bs
      .map((b) => {
        switch (b.t) {
          case 'h':
            return '<h' + Math.min(6, b.level + 1) + '>' + inl(b.c) + '</h' + Math.min(6, b.level + 1) + '>';
          case 'p':
            return '<p>' + inl(b.c) + '</p>';
          case 'code':
            return '<pre><code>' + esc(b.v) + '</code></pre>';
          case 'hr':
            return '<hr>';
          case 'quote':
            return '<blockquote>' + blocks(b.blocks) + '</blockquote>';
          case 'callout':
            return '<div class="callout"><div class="ct">' + inl(b.title) + '</div>' + blocks(b.blocks) + '</div>';
          case 'list': {
            const items = b.items.map((it) => '<li>' + (it.task === null ? '' : it.task ? '☑ ' : '☐ ') + blocks(it.blocks) + '</li>').join('');
            return b.ordered ? '<ol start="' + b.start + '">' + items + '</ol>' : '<ul>' + items + '</ul>';
          }
          case 'table':
            return (
              '<table><tr>' +
              b.head.map((c) => '<th>' + inl(c) + '</th>').join('') +
              '</tr>' +
              b.rows.map((r) => '<tr>' + r.map((c) => '<td>' + inl(c) + '</td>').join('') + '</tr>').join('') +
              '</table>'
            );
        }
      })
      .join('');

  /* ---------- the map as a picture ---------- */
  const svg = drawMap(canvas, (n) => (n.type === 'file' && n.file ? idOf(n.file) : undefined));

  /* ---------- steps and pages ---------- */
  const steps = (canvas.matnotes as { steps?: unknown } | undefined)?.steps;
  const stepIds = Array.isArray(steps) ? steps.filter((s): s is string => typeof s === 'string') : [];
  const stepNodes = stepIds.map((id) => canvas.nodes.find((n) => n.id === id)).filter((n): n is CanvasNode => !!n);
  const stepLabel = (n: CanvasNode) => (n.type === 'file' ? titleOf(n.file ?? '') : (n.text ?? n.label ?? '').split('\n')[0]!.slice(0, 80));
  const stepPage = stepNodes.map((n) => (n.type === 'file' && n.file ? idOf(n.file) : undefined));
  const stepsHtml = stepNodes.length
    ? '<section class="steps"><h2>Step through</h2><ol>' +
      stepNodes.map((n, i) => '<li>' + (stepPage[i] ? '<a href="#' + stepPage[i] + '">' + esc(stepLabel(n)) + '</a>' : esc(stepLabel(n))) + '</li>').join('') +
      '</ol></section>'
    : '';

  const pagesHtml = [...ids.entries()]
    .map(([file, id]) => {
      const text = fs.readFileSync(sys.full(file), 'utf8');
      const at = stepPage.indexOf(id);
      let next = '';
      if (at >= 0) {
        const after = stepPage.slice(at + 1).find((p) => !!p);
        next = '<p class="next">Step ' + (at + 1) + ' of ' + stepNodes.length + (after ? ' · <a href="#' + after + '">Next step →</a>' : '') + '</p>';
      }
      const body = blocks(parseMarkdown(text).blocks) || '<p class="dim">Nothing written yet.</p>';
      return '<section class="page" id="' + id + '"><a class="back" href="#map">← ' + esc(title) + '</a><h1>' + esc(titleOf(file)) + '</h1>' + next + body + '</section>';
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#16131f;color:#ece8f6;font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{padding:14px 16px 4px}
h1{font-size:1.4rem;margin:.2em 0 .4em}
h2{font-size:1.15rem;margin:1.1em 0 .4em}
h3,h4,h5,h6{font-size:1rem;margin:1em 0 .3em}
a{color:#5fd6d0}
#map{padding:0 8px 10px}
#map svg{width:100%;height:auto;display:block;background:#1c1828;border-radius:10px}
.hint{color:#9b94b0;font-size:.85rem;padding:0 16px}
.steps{padding:0 16px 20px}
.page{display:none;padding:12px 16px 40px;max-width:760px}
.page:target{display:block}
body:has(.page:target) #map,body:has(.page:target) .steps,body:has(.page:target) header,body:has(.page:target) .hint{display:none}
.back{display:inline-block;margin:4px 0 6px;text-decoration:none}
.next{color:#9b94b0;font-size:.9rem}
img{max-width:100%;border-radius:6px}
blockquote{margin:0 0 .8em;padding:2px 14px;border-left:3px solid #4a4360;color:#b9b2cc}
.callout{margin:0 0 .9em;padding:8px 14px;border-left:3px solid #5fd6d0;background:#221d31;border-radius:8px}
.ct{font-weight:700}
pre{background:#0f0d16;padding:10px;border-radius:8px;overflow-x:auto}
code{font-family:ui-monospace,Consolas,monospace;font-size:.9em}
table{border-collapse:collapse}td,th{border:1px solid #4a4360;padding:4px 8px}
mark{background:#6b6830;color:inherit}
.tag{color:#5fd6d0}.nolink{color:#b9b2cc}.dim{color:#9b94b0}
.yt{display:inline-block;padding:6px 12px;border:1px solid #5fd6d0;border-radius:8px;text-decoration:none;margin:4px 0}
</style>
</head>
<body>
<header><h1 id="top">${esc(title)}</h1></header>
<p class="hint">Tap a box to read its page. Pinch to zoom.</p>
<div id="map">${svg}</div>
${stepsHtml}
${pagesHtml}
</body>
</html>
`;
  return { html, pages: ids.size, pictures, leftOut: [...new Set(leftOut)] };
}

/* the map, as Mat Notes draws it: groups behind, connectors, then boxes */
export function drawMap(canvas: Canvas, linkOf: (n: CanvasNode) => string | undefined): string {
  const nodes = canvas.nodes;
  if (!nodes.length) return '<svg viewBox="0 0 400 120" xmlns="http://www.w3.org/2000/svg"><text x="20" y="60" fill="#9b94b0">An empty map</text></svg>';
  const pad = 30;
  const x0 = Math.min(...nodes.map((n) => n.x)) - pad;
  const y0 = Math.min(...nodes.map((n) => n.y)) - pad;
  const x1 = Math.max(...nodes.map((n) => n.x + n.width)) + pad;
  const y1 = Math.max(...nodes.map((n) => n.y + n.height)) + pad;
  const out: string[] = [];
  out.push(`<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">`);
  out.push('<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke"/></marker></defs>');
  for (const g of nodes.filter((n) => n.type === 'group')) {
    const c = colorValue(g.color) ?? '#8a82a6';
    out.push(`<rect x="${g.x}" y="${g.y}" width="${g.width}" height="${g.height}" rx="12" fill="${c}" fill-opacity="0.08" stroke="${c}" stroke-opacity="0.6" stroke-width="2"/>`);
    if (g.label) out.push(`<text x="${g.x + 12}" y="${g.y + 22}" fill="${c}" font-size="15" font-weight="700">${esc(g.label)}</text>`);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of canvas.edges) {
    const a = byId.get(e.fromNode);
    const b = byId.get(e.toNode);
    if (!a || !b) continue;
    const sides = facingSides(a, b);
    const p = sidePoint(a, e.fromSide ?? sides.from);
    const q = sidePoint(b, e.toSide ?? sides.to);
    const c = colorValue(e.color) ?? '#8a82a6';
    const line = lineOf(e);
    out.push(
      `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${c}" stroke-width="${line === 'thick' ? 4 : 2}"${line === 'dotted' ? ' stroke-dasharray="2 6"' : ''} stroke-linecap="round"${(e.toEnd ?? 'arrow') === 'arrow' ? ' marker-end="url(#arrow)"' : ''}${e.fromEnd === 'arrow' ? ' marker-start="url(#arrow)"' : ''}/>`
    );
    if (e.label) out.push(`<text x="${(p.x + q.x) / 2}" y="${(p.y + q.y) / 2 - 6}" fill="#ece8f6" font-size="13" text-anchor="middle" paint-order="stroke" stroke="#1c1828" stroke-width="4">${esc(e.label)}</text>`);
  }
  for (const n of nodes.filter((m) => m.type !== 'group')) {
    const c = colorValue(n.color) ?? '#8a82a6';
    const label = n.type === 'file' ? titleOf(n.file ?? '') : n.type === 'link' ? (n.url ?? '') : (n.text ?? '');
    const link = linkOf(n);
    const box = `<g transform="translate(${n.x},${n.y})"><path d="${shapePath(shapeOf(n), n.width, n.height)}" fill="${c}" fill-opacity="0.16" stroke="${c}" stroke-width="2"/><foreignObject x="6" y="4" width="${Math.max(0, n.width - 12)}" height="${Math.max(0, n.height - 8)}"><div xmlns="http://www.w3.org/1999/xhtml" style="height:100%;display:flex;align-items:center;justify-content:center;text-align:center;color:#ece8f6;font-size:14px;line-height:1.25;overflow:hidden;${n.type === 'file' ? 'font-weight:600;' : ''}">${esc(label)}</div></foreignObject></g>`;
    out.push(link ? `<a href="#${link}">${box}</a>` : box);
  }
  out.push('</svg>');
  return out.join('');
}

/** Writes the export next to nothing it would replace: the caller chose the file. */
export function writePhoneExport(sys: Systems, rel: string, file: string): PhoneExport {
  const res = buildPhoneExport(sys, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, res.html, 'utf8');
  return res;
}
