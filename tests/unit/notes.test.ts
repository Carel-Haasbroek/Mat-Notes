import { describe, expect, it } from 'vitest';
import {
  addToTrash,
  commentsOf,
  firstCrossed,
  makeNote,
  nextNoteAfter,
  noteAt,
  noteLines,
  parseNotes,
  stopAt,
  triggeredNotes,
  withComment,
  withoutComment,
  type Note
} from '../../src/shared/notes';
import { parsePrefs } from '../../src/shared/prefs';

const at = (id: string, time: number): Note => ({ id, time });

describe('threads', () => {
  it('a note from before threads reads as one comment, signed with the first-run name', () => {
    const old: Note = { id: 'a', time: 1, text: 'Hips low' };
    expect(commentsOf(old, 'Coach')).toEqual([{ id: 'a:1', author: 'Coach', text: 'Hips low', at: 0 }]);
    expect(noteLines(old, 'Coach')).toEqual(['Coach: Hips low']);
    expect(commentsOf({ id: 'b', time: 1 })).toEqual([]);
  });

  it('adding to an old note makes the thread real, and keeps text in step', () => {
    const old: Note = { id: 'a', time: 1, text: 'Hips low', extra: 'kept' };
    const n = withComment(old, '  and frame first ', 'Ana', 'Coach', 5)!;
    expect(n.comments!.map((c) => [c.author, c.text])).toEqual([
      ['Coach', 'Hips low'],
      ['Ana', 'and frame first']
    ]);
    expect(n.text).toBe('Hips low');
    expect(n.extra).toBe('kept');
    expect(withComment(old, '   ', 'Ana')).toBeNull();
  });

  it('removing the first comment hands text to the next one', () => {
    const n = withComment(makeNote(3, 'one', 'Ana', {}, 1), 'two', 'Ben', '', 2)!;
    const out = withoutComment(n, n.comments![0]!.id);
    expect(out.text).toBe('two');
    expect(out.author).toBe('Ben');
  });

  it('a drawing-only note has no thread', () => {
    const n = makeNote(3, '  ', 'Ana', { shapes: [], canvasW: 960, canvasH: 540 });
    expect(n.comments).toEqual([]);
    expect(n.author).toBe('');
  });

  it('reads leniently', () => {
    expect(parseNotes('[{"id":"a","time":2},{"id":"b"},null]')).toHaveLength(1);
    expect(parseNotes('nope')).toEqual([]);
  });
});

describe('playback', () => {
  const notes = [at('a', 10), at('b', 20), at('c', 30)];

  it('a tick shows the notes it crossed; a seek shows the one just behind', () => {
    expect(triggeredNotes(notes, 10.1, 9.9, false, 1).map((n) => n.id)).toEqual(['a']);
    expect(triggeredNotes(notes, 10.1, 10.0, false, 1)).toEqual([]);
    expect(triggeredNotes(notes, 20.8, 0, true, 1).map((n) => n.id)).toEqual(['b']);
    expect(triggeredNotes(notes, 20.4, 0, true, 0.01).map((n) => n.id)).toEqual(['b']); /* a seek reaches at least 0.5 s */
  });

  it('stops at the first note crossed, or the play-to target, whichever is sooner', () => {
    expect(firstCrossed(notes, 5, 25)).toBe(10);
    expect(stopAt(notes, 9, 11, true, null)).toBe(10);
    expect(stopAt(notes, 9, 11, false, null)).toBeNull();
    expect(stopAt(notes, 19, 21, false, 20)).toBe(20);
    expect(stopAt(notes, 19, 21, false, 30)).toBeNull();
  });

  it('play to next note moves on from a note it is sitting on', () => {
    expect(nextNoteAfter(notes, 10)).toBe(20);
    expect(nextNoteAfter(notes, 9.9)).toBe(10);
    expect(nextNoteAfter(notes, 30)).toBeNull();
  });

  it('the strip shows the latest note at or before now', () => {
    expect(noteAt(notes, 25)?.id).toBe('b');
    expect(noteAt(notes, 9.97)?.id).toBe('a');
    expect(noteAt(notes, 5)).toBeNull();
  });

  it('the trash keeps the newest 50', () => {
    let t = addToTrash([], at('x', 1), 1);
    for (let i = 0; i < 60; i++) t = addToTrash(t, at('n' + i, i), i + 2);
    expect(t).toHaveLength(50);
    expect(t[0]!.note.id).toBe('n59');
  });
});

describe('player settings in preferences', () => {
  it('read as Video Notes reads them, with its defaults', () => {
    expect(parsePrefs(null).prefs).toMatchObject({ overlayHold: 1, autoPause: false, notePanelOpen: true, hudOpen: true, volume: 1, muted: false });
    const p = parsePrefs(JSON.stringify({ overlayHold: 9, autoPause: true, notePanelOpen: false, volume: -2 })).prefs;
    expect(p).toMatchObject({ overlayHold: 2, autoPause: true, notePanelOpen: false, volume: 0 });
  });
});
