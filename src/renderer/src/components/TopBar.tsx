import { toolById } from '@shared/tools';
import { useApp } from '../state/app';
import styles from './Shell.module.css';

const ALL = '*';
const ADD = '+';

/*
 * Along the top: the name, Home and a tab per open tool, the vault picker and
 * Help and Settings. A tool's own sub-tabs sit under this, in the tool.
 */
export function TopBar() {
  const view = useApp((s) => s.view);
  const open = useApp((s) => s.open);
  const goHome = useApp((s) => s.goHome);
  const openTool = useApp((s) => s.openTool);
  const closeTool = useApp((s) => s.closeTool);
  const setPrefsOpen = useApp((s) => s.setPrefsOpen);

  return (
    <header className={`${styles.topbar} mn-topbar`}>
      <h1 className={`${styles.brand} mn-title`}>Mat Notes</h1>
      <nav className={styles.tabs} aria-label="Tools">
        <button
          type="button"
          className={`${styles.tab} ${view === 'home' ? styles.selected : ''}`}
          aria-current={view === 'home' ? 'page' : undefined}
          onClick={goHome}
          data-testid="tab-home"
        >
          Home
        </button>
        {open.map((id) => (
          <span key={id} className={`${styles.tab} ${styles.toolTab} ${view === id ? styles.selected : ''}`}>
            <button
              type="button"
              className={styles.tabLabel}
              aria-current={view === id ? 'page' : undefined}
              onClick={() => openTool(id)}
              data-testid={`tab-${id}`}
            >
              {toolById(id)?.name}
            </button>
            <button
              type="button"
              className={styles.tabClose}
              title={'Close ' + toolById(id)?.name}
              aria-label={'Close ' + toolById(id)?.name}
              onClick={() => closeTool(id)}
              data-testid={`close-${id}`}
            >
              ×
            </button>
          </span>
        ))}
      </nav>
      <span className={styles.grow} />
      <VaultPicker />
      <button type="button" onClick={() => useApp.getState().setHelpOpen(true)} title="What each tool does, and the keys (F1)" data-testid="help-btn">
        Help
      </button>
      <button type="button" onClick={() => setPrefsOpen(true)} title="Your name, the look, vaults and backups" data-testid="prefs-btn">
        Settings
      </button>
    </header>
  );
}

/* Which vault the session list shows. Picking one you can write to also makes it where
   new sessions go, as in Video Notes. */
function VaultPicker() {
  const vaults = useApp((s) => s.vaults);
  const vaultView = useApp((s) => s.prefs.vaultView);
  const viewVault = useApp((s) => s.viewVault);
  const addVault = useApp((s) => s.addVault);
  if (!vaults.length) return null;

  const several = vaults.length > 1;
  const shown = vaults.some((v) => v.id === vaultView) ? vaultView : several ? ALL : (vaults[0]?.id ?? ALL);

  return (
    <label className={styles.vaultPicker}>
      <span className="sr">Vault</span>
      <select
        value={shown}
        data-testid="vault-picker"
        title="Which vault's sessions to show"
        onChange={(e) => {
          const v = e.target.value;
          if (v === ADD) void addVault();
          else void viewVault(v === ALL ? '' : v);
        }}
      >
        {several && <option value={ALL}>All vaults</option>}
        {vaults.map((v) => (
          <option key={v.id} value={v.id} disabled={!v.available}>
            {v.name + (v.available ? '' : ' (not found)')}
          </option>
        ))}
        <option value={ADD}>Add a vault…</option>
      </select>
    </label>
  );
}
