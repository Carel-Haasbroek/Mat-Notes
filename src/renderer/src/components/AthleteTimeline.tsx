import { useEffect, useState } from 'react';
import { parseNotes, tagCounts, type Note } from '@shared/notes';
import { entryName, type LibraryEntry, type TreeFolder } from '@shared/sessions';
import { useSessions } from '../state/sessions';
import { Dialog } from './Dialog';
import styles from './Sessions.module.css';

/*
 * An athlete over time. A session folder is usually the athlete's name, so a folder's
 * sessions (and those in folders inside it) are their timeline: each session by date,
 * with how often each tag came up. Only reads; nothing here changes a note.
 */

interface Row {
  entry: LibraryEntry;
  /** when the session was reviewed: its first note, else when it was last opened */
  when: number;
  notes: number;
  tags: Map<string, number>;
}

const day = (ms: number): string => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

function sessionsIn(n: TreeFolder): LibraryEntry[] {
  return [...n.sessions, ...n.folders.flatMap(sessionsIn)];
}

function firstMoment(notes: Note[]): number {
  let first = 0;
  for (const n of notes) {
    const at = typeof n.at === 'number' ? n.at : 0;
    if (at > 0 && (!first || at < first)) first = at;
  }
  return first;
}

export function AthleteTimeline(props: { folder: TreeFolder; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let gone = false;
    void (async () => {
      const entries = sessionsIn(props.folder);
      const out = await Promise.all(
        entries.map(async (entry): Promise<Row> => {
          const notes = parseNotes(await window.matNotes.store.get(entry.key).catch(() => null));
          const tags = new Map<string, number>();
          for (const t of tagCounts(notes)) tags.set(t.tag, t.count);
          return { entry, when: firstMoment(notes) || (typeof entry.lastOpened === 'number' ? entry.lastOpened : 0), notes: notes.length, tags };
        })
      );
      if (!gone) setRows(out.sort((a, b) => a.when - b.when));
    })();
    return () => {
      gone = true;
    };
  }, [props.folder]);

  /* every tag used, most used first, with its count in each session in date order */
  const all = new Map<string, { tag: string; total: number }>();
  for (const r of rows ?? [])
    for (const [tag, count] of r.tags) {
      const k = tag.toLowerCase();
      const now = all.get(k) ?? { tag, total: 0 };
      now.total += count;
      all.set(k, now);
    }
  const tags = [...all.values()].sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag));
  const countIn = (r: Row, tag: string): number => {
    for (const [t, c] of r.tags) if (t.toLowerCase() === tag.toLowerCase()) return c;
    return 0;
  };
  const most = Math.max(1, ...(rows ?? []).flatMap((r) => [...r.tags.values()]));

  return (
    <Dialog title={props.folder.name + ': over time'} onClose={props.onClose} wide testId="timeline">
      {!rows ? (
        <p className={styles.dim}>Reading the notes…</p>
      ) : !rows.length ? (
        <p className={styles.dim}>There are no sessions in this folder yet.</p>
      ) : (
        <>
          <p className={styles.dim}>
            {rows.length} session{rows.length === 1 ? '' : 's'}, oldest first. Tag notes in Review (guard pass, sweep, mistake…) and they are counted here.
          </p>
          {tags.length > 0 && (
            <table className={styles.timeline} data-testid="timeline-tags">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th>All</th>
                  <th>Session by session</th>
                </tr>
              </thead>
              <tbody>
                {tags.map((t) => (
                  <tr key={t.tag} data-testid="timeline-tag">
                    <td>{t.tag}</td>
                    <td>{t.total}</td>
                    <td>
                      <span className={styles.bars} title={rows.map((r) => entryName(r.entry) + ': ' + countIn(r, t.tag)).join('\n')}>
                        {rows.map((r) => (
                          <i key={r.entry.key} style={{ height: Math.max(2, (countIn(r, t.tag) / most) * 22) + 'px', opacity: countIn(r, t.tag) ? 1 : 0.25 }} />
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <table className={styles.timeline} data-testid="timeline-sessions">
            <thead>
              <tr>
                <th>Date</th>
                <th>Session</th>
                <th>Notes</th>
                <th>Tags</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.entry.key} data-testid="timeline-session">
                  <td>{day(r.when)}</td>
                  <td>
                    <button
                      type="button"
                      className={styles.linkBtn}
                      onClick={() => {
                        props.onClose();
                        void useSessions.getState().open(r.entry);
                      }}
                    >
                      {entryName(r.entry)}
                    </button>
                  </td>
                  <td>{r.notes}</td>
                  <td className={styles.dim}>{[...r.tags].map(([t, c]) => t + (c > 1 ? ' ×' + c : '')).join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Dialog>
  );
}

