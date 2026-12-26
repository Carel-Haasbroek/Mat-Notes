import { Fragment, type ReactNode } from 'react';
import type { EmbedInfo } from '@shared/api';
import { decodeTarget, isLocalSrc, parseMarkdown, timeFragment, youTube, type Block, type Inline } from '@shared/markdown';
import styles from './Page.module.css';

/*
 * A page, drawn from its Markdown as React elements: nothing in a page goes into the
 * window as HTML. Links to other pages open them; ones whose page doesn't exist yet
 * show dimmed, as in Obsidian, and clicking one makes it.
 */
export interface MarkdownProps {
  embeds: Record<string, EmbedInfo>;
  /** whether a [[link]] names a page that exists */
  exists: (target: string) => boolean;
  onLink: (target: string, heading: string) => void;
  /** a page embedded in a page shows its text, one level deep */
  depth?: number;
}

const CALLOUT_ICON: Record<string, string> = {
  note: '✎',
  tip: '★',
  hint: '★',
  info: 'ℹ',
  warning: '!',
  caution: '!',
  danger: '‼',
  important: '!',
  question: '?',
  faq: '?',
  success: '✓',
  check: '✓',
  example: '▸',
  quote: '“',
  bug: '✗',
  failure: '✗'
};

function width(size: string): number | undefined {
  const m = size.match(/^(\d{1,4})(?:x\d{1,4})?$/);
  return m ? Number(m[1]) : undefined;
}

function YouTubeFrame(props: { id: string; start: number; title: string }) {
  const src = 'https://www.youtube-nocookie.com/embed/' + props.id + (props.start ? '?start=' + Math.floor(props.start) : '');
  return (
    <span className={styles.videoBox}>
      <iframe
        src={src}
        title={props.title || 'YouTube video'}
        allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        data-testid="page-youtube"
      />
    </span>
  );
}

function Embed(props: MarkdownProps & { target: string; heading: string; size: string }) {
  const info = props.embeds[props.target];
  if (!info) return <span className={styles.embedLoading}>{props.target}</span>;
  if (info.kind === 'missing')
    return (
      <span className={styles.embedMissing} data-testid="page-embed-missing">
        {props.target} isn’t in the Systems folder
      </span>
    );
  if (info.kind === 'image') return <img className={styles.picture} src={info.url} alt={props.size && !width(props.size) ? props.size : props.target} style={{ width: width(props.size) }} data-testid="page-picture" />;
  if (info.kind === 'video') {
    const t = timeFragment(props.heading);
    const src = info.url + (t ? '#t=' + t.start + (t.end !== null ? ',' + t.end : '') : '');
    return <video className={styles.clip} src={src} controls preload="metadata" style={{ width: width(props.size) }} data-testid="page-clip" />;
  }
  if (info.kind === 'audio') return <audio src={info.url} controls preload="metadata" />;
  if (info.kind === 'page') {
    const title = props.target.replace(/^.*\//, '');
    if ((props.depth ?? 0) >= 1)
      return (
        <a className={styles.wiki} onClick={() => props.onLink(props.target, props.heading)}>
          {title}
        </a>
      );
    return (
      <span className={styles.embedPage} data-testid="page-embed">
        <a className={styles.embedTitle} onClick={() => props.onLink(props.target, props.heading)}>
          {title}
        </a>
        <MarkdownView {...props} text={info.text ?? ''} depth={(props.depth ?? 0) + 1} />
      </span>
    );
  }
  return <span className={styles.embedLoading}>{props.target}</span>;
}

function Inlines(props: MarkdownProps & { list: Inline[] }): ReactNode {
  return props.list.map((n, i) => {
    switch (n.t) {
      case 'text':
        return <Fragment key={i}>{n.v}</Fragment>;
      case 'br':
        return <br key={i} />;
      case 'code':
        return <code key={i}>{n.v}</code>;
      case 'b':
        return (
          <strong key={i}>
            <Inlines {...props} list={n.c} />
          </strong>
        );
      case 'i':
        return (
          <em key={i}>
            <Inlines {...props} list={n.c} />
          </em>
        );
      case 's':
        return (
          <s key={i}>
            <Inlines {...props} list={n.c} />
          </s>
        );
      case 'mark':
        return (
          <mark key={i}>
            <Inlines {...props} list={n.c} />
          </mark>
        );
      case 'tag':
        return (
          <span key={i} className={styles.tag}>
            #{n.v}
          </span>
        );
      case 'wiki': {
        const there = props.exists(n.target);
        return (
          <a
            key={i}
            className={there ? styles.wiki : styles.wikiMissing}
            onClick={() => props.onLink(n.target, n.heading)}
            title={there ? n.target : n.target + ' — no page yet; click to make it'}
            data-testid="page-link"
            data-target={n.target}
          >
            {n.alias || n.target + (n.heading ? ' › ' + n.heading : '')}
          </a>
        );
      }
      case 'embed':
        return <Embed key={i} {...props} target={n.target} heading={n.heading} size={n.size} />;
      case 'img': {
        const yt = youTube(n.src);
        if (yt) return <YouTubeFrame key={i} id={yt.id} start={yt.start} title={n.alt} />;
        if (!isLocalSrc(n.src))
          return (
            <a key={i} className={styles.external} onClick={() => void window.matNotes.openExternal(n.src)} title={n.src}>
              {n.alt || 'picture'} ↗
            </a>
          );
        /* ![](picture.png) with a plain name is a file in the vault, as in Obsidian */
        return <Embed key={i} {...props} target={decodeTarget(n.src)} heading="" size="" />;
      }
      case 'link': {
        if (/^https?:/i.test(n.href))
          return (
            <a key={i} className={styles.external} onClick={() => void window.matNotes.openExternal(n.href)} title={n.href}>
              <Inlines {...props} list={n.c} />
            </a>
          );
        const target = decodeTarget(n.href).replace(/\.md$/i, '');
        return (
          <a key={i} className={props.exists(target) ? styles.wiki : styles.wikiMissing} onClick={() => props.onLink(target, '')} data-testid="page-link" data-target={target}>
            <Inlines {...props} list={n.c} />
          </a>
        );
      }
    }
  });
}

function Blocks(props: MarkdownProps & { blocks: Block[] }): ReactNode {
  return props.blocks.map((b, i) => {
    switch (b.t) {
      case 'h': {
        const H = ('h' + Math.min(6, b.level + 1)) as 'h2';
        return (
          <H key={i}>
            <Inlines {...props} list={b.c} />
          </H>
        );
      }
      case 'p':
        return (
          <p key={i}>
            <Inlines {...props} list={b.c} />
          </p>
        );
      case 'code':
        return (
          <pre key={i} className={styles.code}>
            <code>{b.v}</code>
          </pre>
        );
      case 'hr':
        return <hr key={i} />;
      case 'quote':
        return (
          <blockquote key={i}>
            <Blocks {...props} blocks={b.blocks} />
          </blockquote>
        );
      case 'callout':
        return (
          <div key={i} className={styles.callout} data-kind={b.kind} data-testid="page-callout">
            <div className={styles.calloutTitle}>
              <span aria-hidden>{CALLOUT_ICON[b.kind] ?? '✎'}</span> <Inlines {...props} list={b.title} />
            </div>
            <Blocks {...props} blocks={b.blocks} />
          </div>
        );
      case 'list': {
        const items = b.items.map((it, j) => (
          <li key={j} className={it.task === null ? undefined : styles.task}>
            {it.task !== null && <input type="checkbox" checked={it.task} readOnly tabIndex={-1} />}
            <Blocks {...props} blocks={it.blocks} />
          </li>
        ));
        return b.ordered ? (
          <ol key={i} start={b.start}>
            {items}
          </ol>
        ) : (
          <ul key={i}>{items}</ul>
        );
      }
      case 'table':
        return (
          <table key={i} className={styles.table}>
            <thead>
              <tr>
                {b.head.map((c, j) => (
                  <th key={j}>
                    <Inlines {...props} list={c} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}>
                      <Inlines {...props} list={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
    }
  });
}

export function MarkdownView(props: MarkdownProps & { text: string }) {
  const doc = parseMarkdown(props.text);
  return (
    <div className={styles.markdown} data-testid={props.depth ? undefined : 'page-view'}>
      <Blocks {...props} blocks={doc.blocks} />
    </div>
  );
}
