import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EmbedInfo, SystemsFile } from '@shared/api';
import { embedsIn, parseMarkdown, youTube } from '@shared/markdown';
import { pageResolver, titleOf } from '@shared/pages';
import { fmt } from '@shared/sessions';
import { openMoment, useReviewMentions } from './LinkedText';
import { useApp } from '../state/app';
import { openInObsidian, useSystems } from '../state/systems';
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
  /* false while the page is read again on taking the lock (tests wait on it) */
  const [fresh, setFresh] = useState(true);
  const version = useRef('');
  const latest = useRef('');
  /* the text as it is on disk at `version`: anything else in `latest` is not saved yet */
  const saved = useRef('');
  const inFlight = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);
  const statusRef = useRef<Status>('saved');
  statusRef.current = status;
  const dirty = () => latest.current !== saved.current;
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
    saved.current = r.text;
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

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /*
   * Once the lock is ours, edit what's on disk now, not what was read before. Never over
   * text that isn't saved: a refused save keeps its draft until the coach keeps it as a
   * copy or chooses to load theirs.
   */
  /* before the screen updates, so nothing can see the lock as ours with the old read */
  useLayoutEffect(() => {
    if (lock.state === 'mine' && !timer.current && !inFlight.current && !dirty()) setFresh(false);
  }, [lock.state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lock.state !== 'mine' || timer.current || inFlight.current || dirty()) return;
    const typed = latest.current;
    void window.matNotes.systems.readPage(props.vaultId, props.path).then((r) => {
      if (mounted.current) setFresh(true);
      if ('error' in r || !mounted.current) return;
      /* nothing typed while it was read: show what's on disk now */
      if (latest.current === typed && !timer.current && !inFlight.current) {
        version.current = r.version;
        latest.current = r.text;
        saved.current = r.text;
        setPage({ title: r.title, text: r.text });
        setDraft(r.text);
        setStatus('saved');
        return;
      }
      /* typing started meanwhile: keep it; go on from the new version only if nothing changed */
      if (r.text === saved.current) version.current = r.version;
    });
  }, [lock.state]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the lock banner's reload (after Try again / Take over) keeps unsaved text the same way */
  const reloadKeeping = useCallback(async () => {
    if (dirty()) setStatus('conflict');
    else await load();
  }, [load]);

  /* ---------- saving ---------- */

  /*
   * The text as a new page beside this one, "<title> (my copy DATE)", or "... 2", "... 3"
   * if that is taken: never over a page that's already there.
   */
  const saveCopy = useCallback(
    async (text: string, title: string): Promise<string | null> => {
      const stamp = new Date().toISOString().slice(0, 10);
      const base = title + ' (my copy ' + stamp + ')';
      for (let n = 1; n <= 50; n++) {
        const name = n === 1 ? base : base + ' ' + n;
        const made = await window.matNotes.systems.ensurePage(props.vaultId, name);
        if (!made.ok) {
          notify('The copy could not be made: ' + made.reason);
          return null;
        }
        if (!made.created) continue;
        const read = await window.matNotes.systems.readPage(props.vaultId, made.path);
        if ('error' in read) {
          notify('The copy could not be made: ' + read.error);
          return null;
        }
        const r = await window.matNotes.systems.writePage(props.vaultId, made.path, text, read.version);
        if (!r.ok) {
          notify('The copy could not be saved: ' + r.reason);
          return null;
        }
        await useSystems.getState().refresh();
        return name;
      }
      notify('The copy could not be made: too many copies with that name today.');
      return null;
    },
    [props.vaultId, notify]
  );

  /*
   * Writes what's typed, one save at a time: a save waits for the one before it, so each
   * goes over the version the last one wrote. True if the text on disk is the text typed.
   */
  const save = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    while (inFlight.current) await inFlight.current;
    if (!dirty()) {
      if (mounted.current && statusRef.current !== 'conflict' && statusRef.current !== 'gone') setStatus(timer.current ? 'pending' : 'saved');
      return true;
    }
    /* after a refusal the base is stale: only the banner's choices go on from there */
    if (statusRef.current === 'conflict' || statusRef.current === 'gone') return false;
    const run = (async (): Promise<boolean> => {
      const text = latest.current;
      if (mounted.current) setStatus('saving');
      const r = await window.matNotes.systems.writePage(props.vaultId, props.path, text, version.current);
      if (r.ok) {
        version.current = r.version;
        saved.current = text;
        if (mounted.current) {
          setPage((p) => (p ? { ...p, text } : p));
          setStatus(timer.current ? 'pending' : 'saved');
        }
        return true;
      }
      const next: Status = r.reason === 'changed' || r.reason === 'locked' ? 'conflict' : r.reason === 'gone' ? 'gone' : 'failed';
      statusRef.current = next;
      if (mounted.current) {
        setStatus(next);
        if (r.reason === 'locked') void take(false);
        if (next === 'failed') notify('The page could not be saved: ' + r.reason);
      }
      return false;
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      inFlight.current = null;
    }
  }, [props.vaultId, props.path, notify, take]);

  /*
   * Anything not yet saved goes when the page closes. If it can't go over the page (it
   * changed elsewhere, moved, or the lock was taken), it is kept as a copy instead, since
   * nobody is left looking at the banner.
   */
  const pageTitle = useRef('Page');
  pageTitle.current = page?.title ?? pageTitle.current;
  useEffect(
    () => () => {
      if (!timer.current && !inFlight.current && !dirty()) return;
      const text = latest.current;
      const title = pageTitle.current;
      void save().then(async (ok) => {
        /* still open (the effect re-ran): the banner shows the refusal instead */
        if (ok || mounted.current || latest.current !== text) return;
        const name = await saveCopy(text, title);
        if (name) notify('“' + title + '” changed elsewhere, so your unsaved changes are kept as “' + name + '”.');
      });
    },
    [save, saveCopy, notify]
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
  /* the page's own embeds, and those of pages it embeds (drawn one level in) */
  const wanted = useMemo(() => {
    const own = embedsIn(parseMarkdown(shown));
    const inner = own.flatMap((n) => {
      const info = embeds[n];
      return info?.kind === 'page' && info.text ? embedsIn(parseMarkdown(info.text)) : [];
    });
    return [...new Set([...own, ...inner])];
  }, [shown, embeds]);
  useEffect(() => {
    const missing = wanted.filter((n) => !(n in embeds));
    if (!missing.length) return;
    const t = window.setTimeout(() => {
      void window.matNotes.systems.embeds(props.vaultId, missing).then((got) => {
        /* a name with no answer (the vault went away) counts as missing, not asked again forever */
        const none = Object.fromEntries(missing.filter((n) => !(n in got)).map((n) => [n, { kind: 'missing' } as EmbedInfo]));
        setEmbeds((e) => ({ ...e, ...none, ...got }));
      });
    }, 250);
    return () => window.clearTimeout(t);
  }, [wanted, embeds, props.vaultId]);

  const resolver = useMemo(() => pageResolver(listing?.pages.map((p) => p.path) ?? []), [listing]);
  const exists = useCallback((target: string) => !!resolver(target), [resolver]);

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
    const name = await saveCopy(latest.current, page?.title ?? 'Page');
    if (!name) return;
    notify('Your version is saved as “' + name + '”.');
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
    <div className={styles.pageBox} data-testid="page-editor" data-fresh={fresh}>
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
        {!wantEdit && (
          <button type="button" onClick={() => void openInObsidian(props.vaultId, props.path)} title="Open this page in Obsidian" data-testid="page-obsidian">
            Open in Obsidian
          </button>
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
              /* a refused save stays in edit mode, so its banner and draft stay in view */
              const ok = timer.current || inFlight.current || dirty() ? await save() : statusRef.current !== 'conflict' && statusRef.current !== 'gone';
              if (ok) setWantEdit(false);
            }}
            data-testid="page-done"
          >
            Done
          </button>
        )}
      </div>

      {wantEdit && <LockBanner lock={lock} noun="page" testPrefix="page" className={styles.banner ?? ''} take={take} reload={reloadKeeping} />}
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
