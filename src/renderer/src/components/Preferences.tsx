import { useEffect, useState } from 'react';
import type { BackupPlan, VaultInfo, VideoNotesPrefs } from '@shared/api';
import { exportAll, importBackup } from '../state/backup';
import { NAME_MAX, THEMES } from '@shared/prefs';
import { useApp } from '../state/app';
import { AskText, Confirm, Dialog } from './Dialog';
import styles from './Shell.module.css';

const READ_ONLY = 'Read-only — this vault cannot be written to';
const LOCK_OPEN = 'M4.5 7V5a3.5 3.5 0 0 1 6.5-1.8M3.5 7h8v6h-8z';
const LOCK_SHUT = 'M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6h-9z';

/* Settings (called Preferences before; the component keeps its name, the file is the same) */
export function Preferences() {
  const open = useApp((s) => s.prefsOpen);
  const setPrefsOpen = useApp((s) => s.setPrefsOpen);
  if (!open) return null;
  return (
    <Dialog title="Settings" onClose={() => setPrefsOpen(false)} wide testId="prefs">
      <About />
      <Vaults />
      <Who />
      <Backups />
      <Look />
      <Problems />
      <div className={styles.actions}>
        <button type="button" onClick={() => setPrefsOpen(false)} data-testid="prefs-close">
          Close
        </button>
      </div>
    </Dialog>
  );
}

/* This copy's version, and whether a newer one is out */
function About() {
  const update = useApp((s) => s.update);
  const check = useApp((s) => s.checkForUpdate);
  const status =
    update.status === 'checking'
      ? 'Checking for a newer version…'
      : update.status === 'newer'
        ? 'Version ' + update.latest + ' is out.'
        : update.status === 'latest'
          ? 'Up to date.'
          : update.status === 'failed'
            ? 'Could not check for a newer version (no connection to GitHub).'
            : '';
  return (
    <section className={styles.block}>
      <h3>Mat Notes</h3>
      <div className={styles.whoRow}>
        <span>
          Version <strong data-testid="settings-version">{update.current || '…'}</strong>
        </span>
        <span className={styles.dim} data-testid="settings-update">
          {status}
        </span>
        {update.status === 'newer' && update.url && (
          <button type="button" className="primary" onClick={() => void window.matNotes.openExternal(update.url!)}>
            See what’s new
          </button>
        )}
        <button type="button" disabled={update.status === 'checking'} onClick={() => void check(true)} data-testid="settings-check">
          Check now
        </button>
      </div>
      <p className={styles.hint}>
        The app looks for a newer version once each time it starts. It only ever tells you; nothing is downloaded unless you
        choose to.
      </p>
    </section>
  );
}

function Vaults() {
  const vaults = useApp((s) => s.vaults);
  const addVault = useApp((s) => s.addVault);
  const renameVault = useApp((s) => s.renameVault);
  const forgetVault = useApp((s) => s.forgetVault);
  const [renaming, setRenaming] = useState<VaultInfo | null>(null);
  const [forgetting, setForgetting] = useState<VaultInfo | null>(null);

  return (
    <section className={styles.block}>
      <h3>Vaults</h3>
      <div className={styles.vaultList} data-testid="vault-list">
        {vaults.map((v) => (
          <VaultRow key={v.id} vault={v} many={vaults.length > 1} onRename={setRenaming} onForget={setForgetting} />
        ))}
      </div>
      <button type="button" onClick={() => void addVault()} data-testid="vault-add">
        Add a vault…
      </button>
      <p className={styles.hint}>
        A vault is a folder your notes live in, and all of them are used at once. A vault inside Google Drive or
        Dropbox is how several coaches share one set of notes: point everyone at the same folder. Removing a vault
        here only forgets it. The folder and everything in it stays exactly where it is.
      </p>

      {renaming && (
        <AskText
          title="Rename vault"
          hint="The name is only for this app. The folder keeps its own."
          value={renaming.name}
          testId="rename-vault"
          onCancel={() => setRenaming(null)}
          onSave={(name) => {
            void renameVault(renaming.id, name);
            setRenaming(null);
          }}
        />
      )}
      {forgetting && (
        <Confirm
          title={'Forget “' + forgetting.name + '”?'}
          message="Its folder and every note in it stay exactly where they are. This only takes it off the list, and you can add it again at any time."
          yes="Forget it"
          onNo={() => setForgetting(null)}
          onYes={() => {
            void forgetVault(forgetting.id);
            setForgetting(null);
          }}
        />
      )}
    </section>
  );
}

function VaultRow(props: { vault: VaultInfo; many: boolean; onRename: (v: VaultInfo) => void; onForget: (v: VaultInfo) => void }) {
  const v = props.vault;
  const makeDefault = useApp((s) => s.makeDefault);
  const row = [styles.vaultRow, v.isDefault ? styles.isDefault : '', v.available ? '' : styles.gone].join(' ');
  const sessions = v.sessions + ' session' + (v.sessions === 1 ? '' : 's');

  return (
    <div className={row} data-testid={`vault-${v.id}`}>
      <div className={styles.vaultMain}>
        <div className={styles.vaultName}>{v.name}</div>
        <button
          type="button"
          className={styles.vaultPath}
          title="Open this folder"
          onClick={() => void window.matNotes.vaults.reveal(v.id)}
        >
          {v.available ? sessions + ' · ' + v.path : 'Folder not found · ' + v.path}
        </button>
      </div>
      {v.available && (
        <span
          className={`${styles.badge} ${v.writable ? '' : styles.readOnly}`}
          title={v.writable ? 'You can add and edit notes in this vault' : READ_ONLY}
          data-testid={`access-${v.id}`}
          data-writable={v.writable}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={v.writable ? LOCK_OPEN : LOCK_SHUT} />
          </svg>
          <span className="sr">{v.writable ? 'You can add and edit notes in this vault' : READ_ONLY}</span>
        </span>
      )}
      {v.isDefault ? (
        <span className={styles.vaultTag}>new notes</span>
      ) : (
        v.available && (
          <button type="button" title="New sessions go here" onClick={() => void makeDefault(v.id)} data-testid={`default-${v.id}`}>
            Make default
          </button>
        )
      )}
      <button type="button" title="Rename this vault" aria-label={'Rename ' + v.name} onClick={() => props.onRename(v)} data-testid={`rename-${v.id}`}>
        ✎
      </button>
      {props.many && (
        <button
          type="button"
          className={styles.vaultDel}
          title="Forget this vault"
          aria-label={'Forget ' + v.name}
          onClick={() => props.onForget(v)}
          data-testid={`forget-${v.id}`}
        >
          ✕
        </button>
      )}
    </div>
  );
}

function Who() {
  const userName = useApp((s) => s.prefs.userName);
  const setAskName = useApp((s) => s.setAskName);
  return (
    <section className={styles.block}>
      <h3>Who is commenting</h3>
      <div className={styles.whoRow}>
        <span className={styles.dim}>Signing notes as</span>
        <strong className={styles.whoName} data-testid="who-name">
          {userName || 'not set yet'}
        </strong>
        <button type="button" onClick={() => setAskName('change')} data-testid="who-change">
          Change name
        </button>
      </div>
      <p className={styles.hint}>
        Every comment you add is signed with this name, so several coaches can comment on the same moment and you can
        tell who said what.
      </p>
    </section>
  );
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function Backups() {
  const vaults = useApp((s) => s.vaults);
  const notify = useApp((s) => s.notify);
  const usable = vaults.filter((v) => v.available);
  const [vaultId, setVaultId] = useState(usable.find((v) => v.isDefault)?.id ?? usable[0]?.id ?? '');
  const [plan, setPlan] = useState<BackupPlan | null>(null);
  const [withVideos, setWithVideos] = useState(false);
  const [busy, setBusy] = useState<'' | 'export' | 'import' | 'zip'>('');

  useEffect(() => {
    setPlan(null);
    if (!vaultId) return;
    let gone = false;
    void window.matNotes.vaults.backupPlan(vaultId).then((p) => {
      if (!gone) setPlan(p);
    });
    return () => {
      gone = true;
    };
  }, [vaultId]);

  const run = async (kind: 'export' | 'import' | 'zip', job: () => Promise<void>) => {
    setBusy(kind);
    try {
      await job();
    } catch (err) {
      notify('That did not work: ' + String((err as Error).message || err));
    } finally {
      setBusy('');
    }
  };

  const zip = () =>
    run('zip', async () => {
      const r = await window.matNotes.vaults.backup(vaultId, withVideos);
      if (!r) return;
      notify(r.ok ? 'Backed up ' + r.files + ' files (' + size(r.bytes ?? 0) + ') to ' + r.path + '.' : (r.reason ?? 'The backup could not be made.'));
      if (r.ok) await useApp.getState().setPrefs({ lastBackup: Date.now() });
    });
  const lastBackup = useApp((s) => s.prefs.lastBackup);
  const remindDays = useApp((s) => s.prefs.backupRemindDays);
  const since = lastBackup ? Math.floor((Date.now() - lastBackup) / 86_400_000) : -1;

  return (
    <section className={styles.block}>
      <h3>Backups</h3>
      <div className={styles.backupRow}>
        <button type="button" disabled={!!busy} onClick={() => void run('export', exportAll)} data-testid="export-all">
          {busy === 'export' ? 'Exporting…' : 'Export all notes…'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void run('import', importBackup)} data-testid="import-backup">
          {busy === 'import' ? 'Importing…' : 'Import backup…'}
        </button>
        <button type="button" disabled={!!busy} onClick={() => useApp.getState().setImportOpen(true)} data-testid="prefs-import-vn">
          Import from Video Notes…
        </button>
      </div>
      <p className={styles.hint}>
        Export writes every note, comment, summary and clip into one file. Import reads a file from Mat Notes or Video
        Notes and only ever adds what is missing: nothing you have is changed or removed.
      </p>

      <div className={styles.backupRow}>
        <select value={vaultId} onChange={(e) => setVaultId(e.target.value)} disabled={!!busy || usable.length < 2} aria-label="Vault to back up" data-testid="backup-vault">
          {usable.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <button type="button" className="primary" disabled={!!busy || !vaultId} onClick={() => void zip()} data-testid="backup-vault-btn">
          {busy === 'zip' ? 'Backing up…' : 'Back up the whole vault…'}
        </button>
      </div>
      {plan && (
        <p className={styles.hint} data-testid="backup-plan">
          {plan.files} files, {size(plan.bytes)}.
          {plan.videos > 0 && (
            <label className={styles.check}>
              <input type="checkbox" checked={withVideos} onChange={(e) => setWithVideos(e.target.checked)} data-testid="backup-videos" />
              Include {plan.videos} video {plan.videos === 1 ? 'file' : 'files'} ({size(plan.videoBytes)})
            </label>
          )}
        </p>
      )}
      <p className={styles.hint}>
        Zips everything in the vault folder (pages, maps, notes, summaries) into one dated file, in a folder you
        choose. Your vault is only read, never changed.
      </p>
      <div className={styles.backupRow}>
        <span data-testid="backup-last">
          Last whole-vault backup from this computer: <strong>{since < 0 ? 'never' : since === 0 ? 'today' : since === 1 ? 'yesterday' : since + ' days ago'}</strong>
        </span>
        <label className={styles.check}>
          Remind me after
          <select value={remindDays} onChange={(e) => void useApp.getState().setPrefs({ backupRemindDays: Number(e.target.value) })} data-testid="backup-remind">
            {[0, 7, 14, 30, 60, 90].map((d) => (
              <option key={d} value={d}>
                {d === 0 ? 'never' : d + ' days'}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}

/* The error logs: what goes in them, and a report to send in, shown first */
function Problems() {
  const notify = useApp((s) => s.notify);
  const [report, setReport] = useState<string | null>(null);
  return (
    <section className={styles.block}>
      <h3>When something goes wrong</h3>
      <div className={styles.backupRow}>
        <button type="button" onClick={() => void window.matNotes.log.report().then(setReport)} data-testid="problem-report">
          See the problem report…
        </button>
        <button type="button" onClick={() => void window.matNotes.log.folder()} data-testid="problem-folder">
          Open the logs folder
        </button>
      </div>
      <p className={styles.hint}>
        Errors are logged on this computer, each with the last 10 things done before it (which buttons, tabs and
        shortcuts), so a problem can be traced. Nothing you type and no note is ever in it, folders are shortened,
        and nothing is sent anywhere unless you send it.
      </p>
      {report !== null && (
        <Dialog title="Problem report" onClose={() => setReport(null)} wide testId="problem-dialog">
          <p className={styles.hint}>This is everything in the report. Copy it into a message, or save it as a file to attach.</p>
          <textarea className={styles.report} readOnly value={report} data-testid="problem-text" />
          <div className={styles.actions}>
            <button
              type="button"
              className="primary"
              onClick={async () => {
                await navigator.clipboard.writeText(report);
                notify('The report is copied. Paste it into a message to send it.');
              }}
              data-testid="problem-copy"
            >
              Copy details
            </button>
            <button
              type="button"
              onClick={async () => {
                const file = await window.matNotes.log.save();
                if (file) notify('Saved the report to ' + file + '.');
              }}
              data-testid="problem-save"
            >
              Save report…
            </button>
            <button type="button" onClick={() => setReport(null)}>
              Close
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function Look() {
  const theme = useApp((s) => s.prefs.theme);
  const setTheme = useApp((s) => s.setTheme);
  return (
    <section className={styles.block}>
      <h3>Look</h3>
      <div className={styles.themeRow} role="radiogroup" aria-label="Look">
        {THEMES.map((t) => (
          <button
            key={t.id || 'calm'}
            type="button"
            role="radio"
            aria-checked={t.id === theme}
            className={`${styles.themeChip} ${t.id === theme ? styles.selected : ''}`}
            onClick={() => void setTheme(t.id)}
            data-testid={`theme-${t.id || 'calm'}`}
          >
            <span className={styles.swatch}>
              {t.swatch.map((c) => (
                <i key={c} style={{ background: c }} />
              ))}
            </span>
            {t.name}
          </button>
        ))}
      </div>
    </section>
  );
}

/* The name prompt: on first run it cannot be skipped, since every note is signed. */
export function NameDialog() {
  const mode = useApp((s) => s.askName);
  const adopt = useApp((s) => s.adoptVideoNotes);
  const [vn, setVn] = useState<VideoNotesPrefs | null>(null);
  useEffect(() => {
    if (mode !== 'first') return;
    void window.matNotes.importer.sources().then((r) => setVn(r.prefs));
  }, [mode]);
  const userName = useApp((s) => s.prefs.userName);
  const setName = useApp((s) => s.setName);
  const setAskName = useApp((s) => s.setAskName);
  if (!mode) return null;
  const first = mode === 'first';
  return (
    <AskText
      title={first ? 'Who is commenting?' : 'Change your name'}
      hint={
        first
          ? 'Your name goes on every note you add, so several coaches can comment on the same video.'
          : 'New comments are signed with this name. Comments already saved keep the name they were saved under.'
      }
      value={userName}
      maxLength={NAME_MAX}
      testId="name-dialog"
      onCancel={first ? undefined : () => setAskName(null)}
      onSave={(name) => void setName(name)}
      extra={
        first && vn ? (
          <div className={styles.fromVn} data-testid="name-from-vn">
            <span>Video Notes on this computer signs notes as <strong>{vn.userName}</strong>.</span>
            <button type="button" onClick={() => void adopt(vn)} data-testid="name-use-vn">
              Use that name and look
            </button>
          </div>
        ) : null
      }
    />
  );
}
