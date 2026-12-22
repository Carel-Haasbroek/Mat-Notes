import { useState } from 'react';
import { cleanRel, parseClock, parseYouTube } from '@shared/sessions';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { Dialog } from './Dialog';
import styles from './Sessions.module.css';

const NEW_FOLDER = '\u0000new';

/*
 * New session: a YouTube link (the whole video or part of it) or a video file, with an
 * optional name, the vault it goes in when there is a choice, and a folder.
 */
export function NewSessionDialog() {
  const vaults = useApp((s) => s.vaults);
  const s = useSessions();
  const choices = vaults.filter((v) => v.available && v.writable);
  const [vaultId, setVaultId] = useState(choices.find((v) => v.isDefault)?.id ?? choices[0]?.id ?? '');
  const [link, setLink] = useState('');
  const [part, setPart] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [error, setError] = useState('');
  const close = () => s.setNewOpen(false);

  /* the folder, made first if it is a new one; null when a new name is missing */
  async function chosenFolder(): Promise<string | null> {
    if (folder !== NEW_FOLDER) return folder;
    const rel = cleanRel(newFolder);
    if (!rel) {
      setError('Type a name for the new folder, or pick another.');
      return null;
    }
    return (await s.createFolder(vaultId, rel)) ? rel : null;
  }

  async function fromLink(): Promise<void> {
    const yt = parseYouTube(link);
    if (!yt) {
      setError('Paste a YouTube link, or choose a video file.');
      return;
    }
    let segment = null;
    if (part) {
      /* an empty start means the beginning, or wherever the link itself points */
      const a = start.trim() ? parseClock(start) : yt.startAt;
      if (a === null) return setError('Read the start as 1:30, 1:02:03 or a number of seconds.');
      const b = parseClock(end);
      if (b === null) return setError('Give the end as 4:00, 1:02:03 or a number of seconds.');
      if (b <= a) return setError('The end has to come after the start.');
      segment = { start: a, end: b };
    }
    const f = await chosenFolder();
    if (f === null) return;
    close();
    await s.newFromYouTube(yt.videoId, segment, { vaultId, folder: f, name: name.trim() });
  }

  async function fromFile(): Promise<void> {
    const f = await chosenFolder();
    if (f === null) return;
    const opened = await s.newFromFile({ vaultId, folder: f, name: name.trim() });
    if (opened) close();
  }

  if (!choices.length) {
    return (
      <Dialog title="New session" onClose={close} testId="new-session-dialog">
        <p className={styles.hint}>None of your vaults can be written to right now. Add a vault in Preferences, or check the folder.</p>
      </Dialog>
    );
  }

  return (
    <Dialog title="New session" onClose={close} testId="new-session-dialog">
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          setError('');
          void fromLink();
        }}
      >
        <label className={styles.field}>
          <span>YouTube link</span>
          <input type="text" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" spellCheck={false} data-testid="ns-link" />
        </label>
        <label className={styles.check}>
          <input type="checkbox" checked={part} onChange={(e) => setPart(e.target.checked)} data-testid="ns-part" />
          <span>Only part of this video</span>
        </label>
        {part && (
          <>
            <div className={styles.times}>
              <label className={styles.field}>
                <span>Start</span>
                <input type="text" value={start} onChange={(e) => setStart(e.target.value)} placeholder="1:30" data-testid="ns-start" />
              </label>
              <label className={styles.field}>
                <span>End</span>
                <input type="text" value={end} onChange={(e) => setEnd(e.target.value)} placeholder="4:00" data-testid="ns-end" />
              </label>
            </div>
            <p className={styles.hint}>
              Notes are timed from the start of the part, so 0:00 is where it begins. Leave the start empty to begin where the link points.
            </p>
          </>
        )}
        <label className={styles.field}>
          <span>
            Name <em>optional</em>
          </span>
          <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Joe round 2: the scramble" data-testid="ns-name" />
        </label>
        {choices.length > 1 && (
          <label className={styles.field}>
            <span>Keep it in</span>
            <select
              value={vaultId}
              onChange={(e) => {
                setVaultId(e.target.value);
                setFolder('');
              }}
              data-testid="ns-vault"
            >
              {choices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={styles.field}>
          <span>Folder</span>
          <select value={folder} onChange={(e) => setFolder(e.target.value)} data-testid="ns-folder">
            <option value="">Not in a folder</option>
            {(s.folders[vaultId] ?? []).map((f) => (
              <option key={f} value={f}>
                {f.split('/').join(' / ')}
              </option>
            ))}
            <option value={NEW_FOLDER}>New folder…</option>
          </select>
        </label>
        {folder === NEW_FOLDER && (
          <input type="text" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="Competition 2026/Day 1" aria-label="New folder name" data-testid="ns-new-folder" />
        )}
        {error && (
          <p className={styles.error} role="alert" data-testid="ns-error">
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <button type="button" onClick={() => void fromFile()} data-testid="ns-file">
            Choose a video file…
          </button>
          <span className={styles.grow} />
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" data-testid="ns-open">
            Open
          </button>
        </div>
      </form>
    </Dialog>
  );
}
