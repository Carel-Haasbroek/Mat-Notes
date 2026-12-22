import { useState } from 'react';
import type { VaultInfo } from '@shared/api';
import { NAME_MAX, THEMES } from '@shared/prefs';
import { useApp } from '../state/app';
import { AskText, Confirm, Dialog } from './Dialog';
import styles from './Shell.module.css';

const READ_ONLY = 'Read-only — this vault cannot be written to';
const LOCK_OPEN = 'M4.5 7V5a3.5 3.5 0 0 1 6.5-1.8M3.5 7h8v6h-8z';
const LOCK_SHUT = 'M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6h-9z';

export function Preferences() {
  const open = useApp((s) => s.prefsOpen);
  const setPrefsOpen = useApp((s) => s.setPrefsOpen);
  if (!open) return null;
  return (
    <Dialog title="Preferences" onClose={() => setPrefsOpen(false)} wide testId="prefs">
      <Vaults />
      <Who />
      <Look />
      <div className={styles.actions}>
        <button type="button" onClick={() => setPrefsOpen(false)} data-testid="prefs-close">
          Close
        </button>
      </div>
    </Dialog>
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

function Look() {
  const theme = useApp((s) => s.prefs.theme);
  const setTheme = useApp((s) => s.setTheme);
  return (
    <section className={styles.block}>
      <h3>Look</h3>
      <div className={styles.themeRow} role="radiogroup" aria-label="Look">
        {THEMES.map((t) => (
          <button
            key={t.id || 'neo'}
            type="button"
            role="radio"
            aria-checked={t.id === theme}
            className={`${styles.themeChip} ${t.id === theme ? styles.selected : ''}`}
            onClick={() => void setTheme(t.id)}
            data-testid={`theme-${t.id || 'neo'}`}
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
    />
  );
}
