import { useEffect, useState } from 'react';
import type { ListedVideo, VideoFile } from '@shared/api';
import { entryName, type LibraryEntry } from '@shared/sessions';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { AskText, Confirm } from './Dialog';
import styles from './VideoLibrary.module.css';

/* "12.3 MB" */
function size(bytes: number): string {
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1e3)) + ' KB';
}
const day = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/* ====================================================================================
 * Clips: the videos on this computer the editor can work with. Sessions that have their
 * video here, what was downloaded, and the clips already saved; each opens in the Clipper
 * or plays here.
 * ==================================================================================== */
export function ClipsPage(props: { active: boolean }) {
  const library = useSessions((s) => s.library);
  const showSubTab = useApp((s) => s.showSubTab);
  const prefs = useApp((s) => s.prefs);
  const [found, setFound] = useState<{ downloads: ListedVideo[]; clips: ListedVideo[] } | null>(null);
  const [playing, setPlaying] = useState<ListedVideo | null>(null);
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [renaming, setRenaming] = useState<ListedVideo | null>(null);
  const [binning, setBinning] = useState<ListedVideo | null>(null);
  const notify = useApp((s) => s.notify);

  useEffect(() => {
    void useSessions.getState().ensureLoaded();
  }, []);

  /* looked at again each time the page is shown: a download or a cut may have added one */
  const refresh = async (): Promise<void> => setFound(await window.matNotes.editor.listVideos());
  useEffect(() => {
    if (props.active) void refresh();
  }, [props.active]);

  const toClipper = async (go: () => Promise<unknown>): Promise<void> => {
    await go();
    if (useSessions.getState().current) showSubTab('editor', 'clipper');
  };
  const openFile = (file: VideoFile): Promise<void> => toClipper(() => useSessions.getState().openVideo(file));
  const pickFile = (): Promise<void> =>
    toClipper(async () => {
      const file = await window.matNotes.video.open();
      if (file) await useSessions.getState().openVideo(file);
    });
  const openEntry = (e: LibraryEntry): Promise<void> => toClipper(() => useSessions.getState().open(e, { stay: true }));
  const findEntry = (e: LibraryEntry): Promise<void> => toClipper(() => useSessions.getState().relocate(e, { stay: true }));

  const q = filter.trim().toLowerCase();
  const matches = (text: string): boolean => !q || text.toLowerCase().includes(q);
  const copyOf = (e: LibraryEntry): string => prefs.localCopies[e.key] || (typeof e.localCopy === 'string' ? e.localCopy : '');
  const sessions = library.filter((e) => (e.kind === 'file' || !!copyOf(e)) && matches(entryName(e)));
  /* a download that already belongs to a session says which */
  const sessionOf = (v: VideoFile): LibraryEntry | undefined =>
    library.find((e) => copyOf(e).toLowerCase() === v.path.toLowerCase() || (e.kind === 'file' && e.fileName === v.name && e.fileSize === v.size));
  /* a session made from the file itself would lose its video, so that file stays as it is */
  const fileSessionOf = (v: VideoFile): LibraryEntry | undefined =>
    library.find((e) => e.kind === 'file' && typeof e.filePath === 'string' && e.filePath.toLowerCase() === v.path.toLowerCase());
  const tidy = (v: ListedVideo, e: React.MouseEvent): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const owner = fileSessionOf(v);
    const held = (): void => notify('“' + v.name + '” is the video of the session “' + entryName(owner!) + '”, so it stays as it is.');
    setMenu({
      x: r.left,
      y: r.bottom,
      items: [
        { label: 'Rename…', action: () => (owner ? held() : setRenaming(v)) },
        { label: 'Show in folder', action: () => void window.matNotes.editor.reveal(v.path) },
        { label: 'Move to the Recycle Bin…', danger: true, action: () => (owner ? held() : setBinning(v)) }
      ]
    });
  };
  /* a YouTube session's downloaded copy follows its file */
  const copyMoved = async (from: string, to: string | null): Promise<void> => {
    const copies = { ...useApp.getState().prefs.localCopies };
    let changed = false;
    for (const [k, p] of Object.entries(copies))
      if (p.toLowerCase() === from.toLowerCase()) {
        if (to) copies[k] = to;
        else delete copies[k];
        changed = true;
      }
    if (changed) await useApp.getState().setPrefs({ localCopies: copies });
  };
  const more = (v: ListedVideo) => (
    <button type="button" aria-label={'More for ' + v.name} title="Rename, show in folder, Recycle Bin" onClick={(e) => tidy(v, e)} data-testid="library-more">
      ⋯
    </button>
  );
  const downloads = (found?.downloads ?? []).filter((v) => matches(v.name));
  const clips = (found?.clips ?? []).filter((v) => matches(v.name + ' ' + v.group));

  return (
    <div className={styles.page} data-testid="clips-library">
      <header className={styles.head}>
        <h3>Clips</h3>
        <input type="text" placeholder="Find a video…" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="library-filter" />
        <span className={styles.grow} />
        <button type="button" className="primary" onClick={() => void pickFile()} data-testid="library-open-file">
          Open a video file…
        </button>
        <button type="button" onClick={() => showSubTab('editor', 'download')} data-testid="library-to-download">
          Download from YouTube…
        </button>
        <button type="button" onClick={() => void refresh()} data-testid="library-refresh">
          Refresh
        </button>
      </header>

      {playing && (
        <section className={styles.player} data-testid="library-player">
          <div className={styles.row}>
            <strong className={styles.name}>{playing.name}</strong>
            <span className={styles.grow} />
            <button type="button" onClick={() => void window.matNotes.editor.reveal(playing.path)}>
              Show in folder
            </button>
            <button type="button" onClick={() => setPlaying(null)} data-testid="library-player-close">
              Close
            </button>
          </div>
          <video key={playing.url} src={playing.url} controls autoPlay playsInline className={styles.video} />
        </section>
      )}

      <section className={styles.section}>
        <h4>Sessions with their video on this computer</h4>
        {sessions.length === 0 ? (
          <p className={styles.dim}>{q ? 'None match.' : 'None yet. Open a video file, or download one, and it shows here.'}</p>
        ) : (
          <ul className={styles.list}>
            {sessions.map((e) => (
              <li key={e.key} className={styles.item} data-testid="library-session">
                <span className={styles.name} title={entryName(e)}>
                  {entryName(e)}
                </span>
                <span className={styles.dim}>{e.missing ? 'video not found' : e.kind === 'youtube' ? 'YouTube, downloaded' : 'video file'}</span>
                <span className={styles.grow} />
                {e.missing ? (
                  <button type="button" onClick={() => void findEntry(e)}>
                    Find the video…
                  </button>
                ) : (
                  <button type="button" onClick={() => void openEntry(e)} data-testid="library-session-open">
                    Cut clips
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.section}>
        <h4>Downloaded videos</h4>
        {!found ? (
          <p className={styles.dim}>Looking…</p>
        ) : downloads.length === 0 ? (
          <p className={styles.dim}>{q ? 'None match.' : 'Nothing in the downloads folder yet.'}</p>
        ) : (
          <ul className={styles.list}>
            {downloads.map((v) => {
              const owner = sessionOf(v);
              return (
                <li key={v.path} className={styles.item} data-testid="library-download">
                  <span className={styles.name} title={v.name}>
                    {v.name}
                  </span>
                  <span className={styles.dim}>
                    {size(v.size)} · {day(v.modified)}
                    {owner ? ' · session “' + entryName(owner) + '”' : ''}
                  </span>
                  <span className={styles.grow} />
                  <button type="button" onClick={() => setPlaying(v)} data-testid="library-play">
                    Play
                  </button>
                  <button type="button" onClick={() => void window.matNotes.editor.reveal(v.path)}>
                    Show in folder
                  </button>
                  <button type="button" onClick={() => void openFile(v)} data-testid="library-download-open">
                    Cut clips
                  </button>
                  {more(v)}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={styles.section}>
        <h4>Saved clips</h4>
        {!found ? (
          <p className={styles.dim}>Looking…</p>
        ) : clips.length === 0 ? (
          <p className={styles.dim}>{q ? 'None match.' : 'No clips saved yet. Cut some in the Clipper.'}</p>
        ) : (
          <ul className={styles.list}>
            {clips.map((v) => (
              <li key={v.path} className={styles.item} data-testid="library-clip">
                <span className={styles.name} title={v.name}>
                  {v.name}
                </span>
                <span className={styles.dim}>
                  {v.group} · {size(v.size)} · {day(v.modified)}
                </span>
                <span className={styles.grow} />
                <button type="button" onClick={() => setPlaying(v)} data-testid="library-play">
                  Play
                </button>
                <button type="button" onClick={() => void window.matNotes.editor.reveal(v.path)} data-testid="library-reveal">
                  Show in folder
                </button>
                {more(v)}
              </li>
            ))}
          </ul>
        )}
      </section>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {renaming && (
        <AskText
          title="Rename"
          hint="The file keeps its folder and its type. Nothing is replaced: a name already used there is refused."
          value={renaming.name.replace(/\.[^.]+$/, '')}
          testId="library-rename"
          onCancel={() => setRenaming(null)}
          onSave={async (name) => {
            const v = renaming;
            setRenaming(null);
            const r = await window.matNotes.editor.renameVideo(v.path, name);
            if (!r.ok) return notify(r.reason);
            await copyMoved(v.path, r.video.path);
            if (playing?.path === v.path) setPlaying(null);
            await refresh();
          }}
        />
      )}
      {binning && (
        <Confirm
          title={'Move “' + binning.name + '” to the Recycle Bin?'}
          message="You can restore it from the Recycle Bin if you change your mind."
          yes="Move to Recycle Bin"
          onNo={() => setBinning(null)}
          onYes={async () => {
            const v = binning;
            setBinning(null);
            const r = await window.matNotes.editor.binVideo(v.path);
            if (!r.ok) return notify(r.reason ?? 'It couldn’t be moved.');
            await copyMoved(v.path, null);
            if (playing?.path === v.path) setPlaying(null);
            notify('“' + v.name + '” is in the Recycle Bin.');
            await refresh();
          }}
        />
      )}
    </div>
  );
}
