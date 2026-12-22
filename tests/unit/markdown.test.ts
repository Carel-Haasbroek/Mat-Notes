import { describe, expect, it } from 'vitest';
import { embedKind, embedsIn, parseInline, parseMarkdown, timeFragment, youTube } from '../../src/shared/markdown';

describe('reading pages', () => {
  it('reads inline marks, links and embeds', () => {
    expect(parseInline('**Grip** the *wrist*, ~~not~~ ==this== `code`')).toEqual([
      { t: 'b', c: [{ t: 'text', v: 'Grip' }] },
      { t: 'text', v: ' the ' },
      { t: 'i', c: [{ t: 'text', v: 'wrist' }] },
      { t: 'text', v: ', ' },
      { t: 's', c: [{ t: 'text', v: 'not' }] },
      { t: 'text', v: ' ' },
      { t: 'mark', c: [{ t: 'text', v: 'this' }] },
      { t: 'text', v: ' ' },
      { t: 'code', v: 'code' }
    ]);
    expect(parseInline('see [[Kimura#Grips|the kimura]] and ![[grip.png|300]]')).toEqual([
      { t: 'text', v: 'see ' },
      { t: 'wiki', target: 'Kimura', heading: 'Grips', alias: 'the kimura' },
      { t: 'text', v: ' and ' },
      { t: 'embed', target: 'grip.png', heading: '', size: '300' }
    ]);
    expect(parseInline('[site](https://example.com) ![](https://youtu.be/abcdefghijk?t=1m5s) #guard/closed')).toEqual([
      { t: 'link', href: 'https://example.com', c: [{ t: 'text', v: 'site' }] },
      { t: 'text', v: ' ' },
      { t: 'img', src: 'https://youtu.be/abcdefghijk?t=1m5s', alt: '' },
      { t: 'text', v: ' ' },
      { t: 'tag', v: 'guard/closed' }
    ]);
    /* snake_case and 2*3*4 stay as written; no link inside code */
    expect(parseInline('a_b_c 2 * 3')).toEqual([{ t: 'text', v: 'a_b_c 2 * 3' }]);
    expect(parseInline('`[[not a link]]`')).toEqual([{ t: 'code', v: '[[not a link]]' }]);
  });

  it('reads blocks: headings, lists, tasks, quotes, callouts, code, tables', () => {
    const doc = parseMarkdown(`---
tags: [guard]
---
# Kimura

From **closed guard**.
Second line.

- Break posture
  - pull the head
- [x] Figure four
- [ ] Finish

1. Sit up
2. Over the shoulder

> [!tip] Grip
> Thumbless.

> a quote

\`\`\`
[[not a link]]
\`\`\`

| Step | Cue |
| --- | --- |
| 1 | Hips |

---
%% a note to myself %%
Done`);
    expect(doc.frontmatter).toBe('tags: [guard]');
    const kinds = doc.blocks.map((b) => b.t);
    expect(kinds).toEqual(['h', 'p', 'list', 'list', 'callout', 'quote', 'code', 'table', 'hr', 'p']);
    expect(doc.blocks[1]).toEqual({ t: 'p', c: [{ t: 'text', v: 'From ' }, { t: 'b', c: [{ t: 'text', v: 'closed guard' }] }, { t: 'text', v: '.' }, { t: 'br' }, { t: 'text', v: 'Second line.' }] });
    const list = doc.blocks[2] as Extract<(typeof doc.blocks)[number], { t: 'list' }>;
    expect(list.items.map((it) => it.task)).toEqual([null, true, false]);
    expect(list.items[0]!.blocks.map((b) => b.t)).toEqual(['p', 'list']);
    expect(doc.blocks[3]).toMatchObject({ ordered: true, start: 1 });
    expect(doc.blocks[4]).toMatchObject({ t: 'callout', kind: 'tip', title: [{ t: 'text', v: 'Grip' }] });
    expect(doc.blocks[6]).toEqual({ t: 'code', lang: '', v: '[[not a link]]' });
    expect(doc.blocks[7]).toMatchObject({ head: [[{ t: 'text', v: 'Step' }], [{ t: 'text', v: 'Cue' }]], rows: [[[{ t: 'text', v: '1' }], [{ t: 'text', v: 'Hips' }]]] });
    expect(doc.blocks[9]).toEqual({ t: 'p', c: [{ t: 'text', v: 'Done' }] });
  });

  it('finds embeds, YouTube addresses and clip times', () => {
    expect(embedsIn(parseMarkdown('![[a.png]]\n\n- ![[Clip.mp4#t=5,9]]\n> ![[Kimura]]'))).toEqual(['a.png', 'Clip.mp4', 'Kimura']);
    expect(youTube('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90')).toEqual({ id: 'dQw4w9WgXcQ', start: 90 });
    expect(youTube('https://youtu.be/dQw4w9WgXcQ?t=1m5s')).toEqual({ id: 'dQw4w9WgXcQ', start: 65 });
    expect(youTube('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toEqual({ id: 'dQw4w9WgXcQ', start: 0 });
    expect(youTube('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(timeFragment('t=1:05,1:20')).toEqual({ start: 65, end: 80 });
    expect(timeFragment('t=12')).toEqual({ start: 12, end: null });
    expect([embedKind('a.PNG'), embedKind('b.mp4'), embedKind('Kimura'), embedKind('x.pdf')]).toEqual(['image', 'video', 'page', 'pdf']);
  });
});
