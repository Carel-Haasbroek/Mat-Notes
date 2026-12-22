import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EmbedInfo, SystemsFile } from '@shared/api';
import { embedsIn, parseMarkdown, youTube } from '@shared/markdown';
import { resolvePage, titleOf } from '@shared/pages';
import { fmt } from '@shared/sessions';
import { openMoment, useReviewMentions } from './LinkedText';
import { useApp } from '../state/app';
import { useSystems } from '../state/systems';
import { LockBanner, useEditLock } from '../hooks/useEditLock';
import { AskText } from './Dialog';
import { MarkdownView } from './MarkdownView';
import styles from './Page.module.css';

type Status = 'saved' | 'pending' | 'saving' | 'conflict' | 'gone' | 'failed';

const STATUS_TEXT: Record<Status, string> = {
  saved: 'Saved',
  pending: 'Unsaved changes…',
  saving: 'Saving…',
  conflict: 'Changed elsewhere',
  gone: 'File moved or deleted',
  failed: 'Not saved'
};

/*
 * One page: read it, or edit its Markdown beside a live view. Saves itself 600 ms after
 * typing stops, only over the version it was read as, and only while this window holds
 * the page's edit lock. What the page links to opens in place; what links here is listed
 * beneath.
 */
export function PageEditor(props: {
  vaultId: string;
  path: string;
  /** reading only (Study): no Edit, and a link to a page not yet made doesn't make it */
  readOnly?: boolean;
  /** where a link to another page opens; Pages by default */
  onOpenPage?: (path: string) => void;
}) {
  const notify = useApp((s) => s.notify);
  const listing = useSystems((s) => s.byVault[props.vaultId]);
  const writable = !props.readOnly && !!listing?.writable;
  const openPage = props.onOpenPage ?? ((p: string) => useSystems.getState().openPage(props.vaultId, p));
  const [page, setPage] = useState<{ title: string; text: string } | null>(null);
  const [error, setError] = useState('');
  const [wantEdit, setWantEdit] = useState(false);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<Status>('saved');
  const [embeds, setEmbeds] = useState<Record<string, EmbedInfo>>({});
  const [backlinks, setBacklinks] = useState<{ pages: SystemsFile[]; maps: SystemsFile[] } | null>(null);
  const [askYouTube, setAskYouTube] = useState(false);
  const version = useRef('');
  const latest = useRef('');
  const timer = useRef<number | undefined>(undefined);
  const area = useRef<HTMLTextAreaElement>(null);

  const { lock, take } = useEditLock(props.vaultId, props.path, wantEdit && writable);
  const mentions = useReviewMentions(titleOf(props.path));
  const editing = wantEdit && writable && lock.state === 'mine' && status !== 'conflict' && status !== 'gone';

  /* ---------- loading ---------- */
  const load = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const r = await window.matNotes.systems.readPage(props.vaultId, props.path);
    if ('error' in r) {
      setError(r.error);
      setPage(null);
      return;
    }
    version.current = r.version;
    latest.current = r.text;
    setPage({ title: r.title, text: r.text });
    setDraft(r.text);
    setStatus('saved');
    setError('');
  }, [props.vaultId, props.path]);

  useEffect(() => {
    setWantEdit(false);
    setEmbeds({});
    void load();
    setBacklinks(null);
    void window.matNotes.systems.backlinks(props.vaultId, props.path).then(setBacklinks);
  }, [load, props.vaultId, props.path]);

  /* once the lock is ours, edit what's on disk now, not what was read before */
  useEffect(() => {
    if (lock.state === 'mine' && !timer.current) void load();
  }, [lock.state, load]);

  /* ---------- saving ---------- */
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const text = latest.current;
    setStatus('saving');
    const r = await window.matNotes.systems.writePage(props.vaultId, props.path, text, version.current);
    if (r.ok) {
      version.current = r.version;
      setPage((p) => (p ? { ...p, text } : p));
      setStatus(timer.current ? 'pending' : 'saved');
    } else if (r.reason === 'changed') setStatus('conflict');
    else if (r.reason === 'gone') setStatus('gone');
    else if (r.reason === 'locked') {
      setStatus('conflict');
      void take(false);
    } else {
      setStatus('failed');
      notify('The page could not be saved: ' + r.reason);
    }
  }, [props.vaultId, props.path, notify, take]);

  /* anything not yet saved goes when the page closes */
  useEffect(
    () => () => {
      if (timer.current) void save();
    },
    [save]
  );

  const change = (text: string) => {
    setDraft(text);
    latest.current = text;
    setStatus('pending');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 600);
  };

  /* puts text where the cursor is, on a line of its own if it's a block */
  const insert = (text: string, block = true) => {
    const el = area.current;
    const at = el ? el.selectionStart : draft.length;
    const end = el ? el.selectionEnd : draft.length;
    const before = draft.slice(0, at);
    const after = draft.slice(end);
    /* a blank line apart, so it can't be read as part of a quote or list above it */
    const pre = !block || !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const post = block && !after.startsWith('\n') ? '\n' : '';
    change(before + pre + text + post + after);
    window.setTimeout(() => {
      if (!el) return;
      el.focus();
      const pos = (before + pre + text + post).length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  /* ---------- what the page shows ---------- */
  const shown = editing ? draft : (page?.text ?? '');
  const wanted = useMemo(() => embedsIn(parseMarkdown(shown)), [shown]);
  useEffect(() => {
    const missing = wanted.filter((n) => !(n in embeds));
    if (!missing.length) return;
    const t = window.setTimeout(() => {
      void window.matNotes.systems.embeds(props.vaultId, missing).then((got) => setEmbeds((e) => ({ ...e, ...got })));
    }, 250);
    return () => window.clearTimeout(t);
  }, [wanted, embeds, props.vaultId]);

  const pagePaths = useMemo(() => listing?.pages.map((p) => p.path) ?? [], [listing]);
  const exists = useCallback((target: string) => !!resolvePage(target, pagePaths), [pagePaths]);

  const openLink = async (target: string) => {
    const found = await window.matNotes.systems.resolve(props.vaultId, target);
    if (found && /\.md$/i.test(found)) return openPage(found);
    if (found && /\.canvas$/i.test(found)) return useSystems.getState().openMap(props.vaultId, found);
    if (found) return;
    if (!writable) return notify('There’s no page called “' + target + '” yet.');
    const r = await window.matNotes.systems.ensurePage(props.vaultId, target);
    if (!r.ok) return notify('That page can’t be made: ' + r.reason);
    await useSystems.getState().refresh();
    openPage(r.path);
  };

  const keepCopy = async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const title = (page?.title ?? 'Page') + ' (my copy ' + stamp + ')';
    const made = await window.matNotes.systems.ensurePage(props.vaultId, title);
    if (!made.ok) return notify('The copy could not be made: ' + made.reason);
    const read = await window.matNotes.systems.readPage(props.vaultId, made.path);
    if ('error' in read) return notify('The copy could not be made: ' + read.error);
    const r = await window.matNotes.systems.writePage(props.vaultId, made.path, latest.current, read.version);
    if (!r.ok) return notify('The copy could not be saved: ' + r.reason);
    notify('Your version is saved as “' + title + '”.');
    await useSystems.getState().refresh();
    await load();
  };

  if (error)
    return (
      <div className={styles.pageBox}>
        <p className={styles.problem}>This page can’t be read: {error}</p>
      </div>
    );
  if (!page) return <div className={styles.pageBox} />;

  return (
    <div className={styles.pageBox} data-testid="page-editor">
      <div className={styles.head}>
        <h2 className={styles.title} data-testid="page-title">
          {page.title}
        </h2>
        <span className={styles.status} data-testid="page-status">
          {props.readOnly ? '' : !writable ? 'Read-only' : lock.state === 'theirs' ? 'Viewing' : wantEdit ? STATUS_TEXT[status] : ''}
        </span>
        {editing && (
          <>
            <button
              type="button"
              onClick={async () => {
                const r = await window.matNotes.systems.addAttachment(props.vaultId);
                if (!r) return;
                if ('error' in r) return notify('The file could not be added: ' + r.error);
                insert('![[' + r.name + ']]');
                await useSystems.getState().refresh();
              }}
              data-testid="page-add-picture"
            >
              Add picture or clip…
            </button>
            <button type="button" onClick={() => setAskYouTube(true)} data-testid="page-add-youtube">
              Add YouTube…
            </button>
          </>
        )}
        {writable && !wantEdit && (
          <button type="button" className="primary" onClick={() => setWantEdit(true)} data-testid="page-edit">
            Edit
          </button>
        )}
        {wantEdit && (
          <button
            type="button"
            className="primary"
            onClick={async () => {
              if (timer.current) await save();
              setWantEdit(false);
            }}
            data-testid="page-done"
          >
            Done
          </button>
        )}
      </div>

      {wantEdit && <LockBanner lock={lock} noun="page" testPrefix="page" className={styles.banner ?? ''} take={take} reload={load} />}
      {wantEdit && (status === 'conflict' || status === 'gone') && (
        <div className={styles.banner} data-testid="page-conflict">
          <span>
            {status === 'gone'
              ? 'This page was moved or deleted elsewhere. Your changes are still here: keep them as a copy.'
              : 'This page was changed elsewhere (in Obsidian, or by another coach) while you were editing. Nothing was written over.'}
          </span>
          <button type="button" onClick={() => void keepCopy()} data-testid="page-keep-copy">
            Keep my version as a copy
          </button>
          {status === 'conflict' && (
            <button type="button" onClick={() => void load()} data-testid="page-reload">
              Load theirs
            </button>
          )}
        </div>
      )}

      <div className={editing ? styles.split : styles.single}>
        {editing && (
          <textarea
            ref={area}
            className={styles.source}
            value={draft}
            onChange={(e) => change(e.target.value)}
            spellCheck
            placeholder={'Write about ' + page.title + '. [[Another page]] links to it; ![[picture.png]] shows a picture.'}
            data-testid="page-source"
          />
        )}
        <div className={styles.viewCol}>
          {shown.trim() ? (
            <MarkdownView text={shown} embeds={embeds} exists={exists} onLink={(t) => void openLink(t)} />
          ) : (
            <p className={styles.dim} data-testid="page-empty">
              {writable ? 'Nothing written yet. Edit to write about it.' : 'Nothing written yet.'}
            </p>
          )}

          {((backlinks && (backlinks.pages.length > 0 || backlinks.maps.length > 0)) || (mentions && mentions.length > 0)) && (
            <section className={styles.backlinks} data-testid="page-backlinks">
              {mentions && mentions.length > 0 && (
                <>
                  <h4>In reviews</h4>
                  <ul>
                    {mentions.map((m, i) => (
                      <li key={m.entry.key + i} className={styles.mention}>
                        <a className={styles.wiki} onClick={() => void openMoment(m)} title="Open the session at this moment" data-testid="backlink-review">
                          {m.session} · {fmt(m.time)}
                        </a>
                        <span className={styles.mentionText}>{m.text}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {backlinks && backlinks.maps.length > 0 && (
                <>
                  <h4>On maps</h4>
                  <ul>
                    {backlinks.maps.map((m) => (
                      <li key={m.path}>
                        <a className={styles.wiki} onClick={() => useSystems.getState().openMap(props.vaultId, m.path)} data-testid="backlink-map">
                          {m.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {backlinks && backlinks.pages.length > 0 && (
                <>
                  <h4>Linked from</h4>
                  <ul>
                    {backlinks.pages.map((p) => (
                      <li key={p.path}>
                        <a className={styles.wiki} onClick={() => openPage(p.path)} data-testid="backlink-page">
                          {p.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>
      </div>

      {askYouTube && (
        <AskText
          title="Add a YouTube video"
          hint="Paste its address. Add &t=90 to start at 1:30. Obsidian shows it as a video too."
          value=""
          testId="page-ask"
          onSave={(v) => {
            setAskYouTube(false);
            if (!youTube(v.trim())) return notify('That isn’t a YouTube video address.');
            insert('![](' + v.trim() + ')');
          }}
          onCancel={() => setAskYouTube(false)}
        />
      )}
    </div>
  );
}
