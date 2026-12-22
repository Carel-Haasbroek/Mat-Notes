import { useEffect, useRef, useState } from 'react';
import { SUMMARY_PREFIX, type Summary } from '@shared/backup';
import { noteLines } from '@shared/notes';
import { entryName, fmt, relTime, siblingKey } from '@shared/sessions';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import styles from './Summary.module.css';

const SUMMARIES_PREFIX = 'vnotes:summaries:';
const SAVE_DELAY = 600;

interface Other extends Summary {
  mine?: boolean;
}

/*
 * The Summary sub-tab: your written summary of the open session, every other coach's
 * beneath it (read-only: this install only ever writes your own), and the session's
 * notes, each a jump back into Review.
 */
export function SummaryPage() {
  const current = useSessions((s) => s.current);
  const notes = useSessions((s) => s.notes);
  const reloadSeq = useSessions((s) => s.reloadSeq);
  const requestJump = useSessions((s) => s.requestJump);
  const userName = useApp((s) => s.prefs.userName);
  const legacy = useApp((s) => s.prefs.legacyAuthor);

  const key = current?.entry.key ?? null;
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [others, setOthers] = useState<Other[]>([]);
  const [writable, setWritable] = useState(true);
  const [loaded, setLoaded] = useState(false);

  /* what is waiting to be written, so leaving the page or the session never drops it */
  const pending = useRef<{ key: string; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameRef = useRef(userName);
  nameRef.current = userName;

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const rec: Summary = { text: p.text, updated: Date.now(), author: nameRef.current };
    const ok = await window.matNotes.store.set(siblingKey(p.key, SUMMARY_PREFIX), JSON.stringify(rec));
    if (p.key === keyRef.current) setStatus(ok ? 'Saved' : 'Could not be saved: is this vault read-only?');
  };
  const keyRef = useRef(key);

  useEffect(() => {
    keyRef.current = key;
    setText('');
    setStatus('');
    setOthers([]);
    setLoaded(false);
    if (!key) return;
    let gone = false;
    void (async () => {
      const [raw, canWrite] = await Promise.all([
        window.matNotes.store.get(siblingKey(key, SUMMARIES_PREFIX)),
        window.matNotes.sessions.writable(key).catch(() => true)
      ]);
      if (gone) return;
      let list: Other[] = [];
      try {
        const v = raw ? JSON.parse(raw) : null;
        list = Array.isArray(v) ? v : [];
      } catch {
        list = [];
      }
      const mine = list.find((s) => s.mine);
      const rest = list.filter((s) => !s.mine && typeof s.text === 'string' && s.text.trim());
      setWritable(canWrite !== false);
      if (mine) {
        setText(mine.text ?? '');
        setStatus(mine.updated ? 'Last edited ' + relTime(mine.updated) : '');
      } else if (rest.length) {
        /* nothing of yours here yet: the newest summary is where yours starts, and
           only becomes yours once you change it, so nobody's file is copied unasked */
        const best = rest.reduce((a, b) => ((b.updated ?? 0) > (a.updated ?? 0) ? b : a));
        setText(best.text);
        setStatus('From ' + (best.author || 'another coach') + ' · edit to make it yours');
      }
      setOthers(rest);
      setLoaded(true);
    })();
    return () => {
      gone = true;
      void flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reloadSeq]);

  /* written on the way out, too */
  useEffect(() => {
    const away = () => void flush();
    window.addEventListener('beforeunload', away);
    return () => {
      window.removeEventListener('beforeunload', away);
      void flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const edit = (value: string) => {
    if (!key) return;
    setText(value);
    setStatus('Saving…');
    pending.current = { key, text: value };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY);
  };

  if (!current) {
    return (
      <div className={styles.empty} data-testid="summary-empty">
        <h3>No session open</h3>
        <p>Open a session from the Sessions tab, and its summary shows here.</p>
      </div>
    );
  }

  return (
    <div className={styles.page} data-testid="summary">
      <div className={styles.main}>
        <header className={styles.head}>
          <h2 className={styles.title} data-testid="summary-title">
            {entryName(current.entry)}
          </h2>
          <span className={styles.status} data-testid="summary-status">
            {status}
          </span>
        </header>

        <label className={styles.label} htmlFor="summary-text">
          {userName ? 'Your summary, signed ' + userName : 'Your summary'}
        </label>
        <textarea
          id="summary-text"
          className={styles.text}
          value={text}
          disabled={!loaded || !writable}
          placeholder={writable ? 'What happened in this session, what worked, what to drill next…' : 'This vault is read-only, so a summary cannot be written here.'}
          onChange={(e) => edit(e.target.value)}
          onBlur={() => void flush()}
          data-testid="summary-text"
        />

        {others.length > 0 && (
          <section className={styles.others} data-testid="summary-others">
            <h3>Other coaches</h3>
            {others.map((s, i) => (
              <article key={(s.author ?? '') + i} className={styles.other} data-testid="summary-other">
                <div className={styles.otherHead}>
                  <span className={styles.author}>{s.author || 'Another coach'}</span>
                  {s.updated ? <span className={styles.when}>{relTime(s.updated)}</span> : null}
                </div>
                <div className={styles.otherText}>{s.text}</div>
              </article>
            ))}
          </section>
        )}
      </div>

      <aside className={styles.notes}>
        <h3>{notes.length ? 'Notes (' + notes.length + ')' : 'Notes'}</h3>
        {!notes.length && <p className={styles.none}>No notes on this session yet.</p>}
        <div className={styles.list} data-testid="summary-notes">
          {notes.map((n) => {
            const lines = noteLines(n, legacy);
            return (
              <button type="button" key={String(n.id)} className={styles.row} onClick={() => requestJump(n.time)} title="Show this moment in Review" data-testid="summary-note">
                {n.image ? <img src={n.image} alt={'Drawing at ' + fmt(n.time)} /> : <span className={styles.noImg} />}
                <span className={styles.rowText}>
                  <span className={styles.time}>{fmt(n.time)}</span>
                  {lines.length ? lines.map((l, i) => <span key={i}>{l}</span>) : <span className={styles.muted}>Drawing only</span>}
                </span>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
