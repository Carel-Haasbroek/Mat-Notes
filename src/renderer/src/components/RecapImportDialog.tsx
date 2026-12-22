import { useEffect, useState } from 'react';
import type { RecapFound, RecapImportResult } from '@shared/api';
import { useApp } from '../state/app';
import { targetVault, useSystems } from '../state/systems';
import { Dialog } from './Dialog';
import styles from './Recap.module.css';

/*
 * Import from the old BJJ Recap Tool. Lists the recaps it finds, makes a map from each
 * one chosen, and says what it made. The Recap Tool's own files are only read.
 */
export function RecapImportDialog(props: { onClose: () => void }) {
  const vaults = useApp((s) => s.vaults);
  const view = useApp((s) => s.prefs.vaultView);
  const refresh = useSystems((s) => s.refresh);
  const writable = vaults.filter((v) => v.available && v.writable);
  const [dir, setDir] = useState<string | null>(null);
  const [found, setFound] = useState<RecapFound[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [vault, setVault] = useState(targetVault(vaults, view)?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<RecapImportResult[] | null>(null);
  const [error, setError] = useState('');

  const look = async (d: string | null) => {
    setDir(d);
    setResults(null);
    if (!d) return setFound([]);
    const list = await window.matNotes.systems.listRecaps(d);
    setFound(list);
    setChosen(new Set(list.filter((r) => !r.problem).map((r) => r.folder)));
  };

  useEffect(() => {
    void window.matNotes.systems.recapToolDir().then(look);
  }, []);

  const run = async () => {
    setBusy(true);
    setError('');
    const r = await window.matNotes.systems.importRecaps(vault, [...chosen]);
    setBusy(false);
    if ('error' in r) return setError(r.error);
    setResults(r);
    await refresh();
  };

  return (
    <Dialog title="Import from Recap Tool" onClose={props.onClose} testId="recap-import">
      {!results && (
        <>
          <p className={styles.dim}>
            Each recap becomes a map; its boxes become pages, and decision questions become notes on the map. The Recap Tool’s files are only read, and nothing in
            the vault is replaced.
          </p>
          <div className={styles.toolbar}>
            <span className={styles.dim} data-testid="recap-dir">
              {dir ?? 'The Recap Tool’s folder wasn’t found.'}
            </span>
            <button
              type="button"
              onClick={async () => {
                const d = await window.matNotes.systems.pickRecapFolder();
                if (d) await look(d);
              }}
              data-testid="recap-choose"
            >
              Choose folder…
            </button>
          </div>
          {found && found.length === 0 && dir && <p className={styles.dim}>No recaps there.</p>}
          {found && found.length > 0 && (
            <ul className={styles.list} data-testid="recap-list">
              {found.map((r) => (
                <li key={r.folder}>
                  <label className={styles.checkRow} data-testid="recap-row">
                    <input
                      type="checkbox"
                      disabled={!!r.problem}
                      checked={chosen.has(r.folder)}
                      onChange={(e) => {
                        const next = new Set(chosen);
                        if (e.target.checked) next.add(r.folder);
                        else next.delete(r.folder);
                        setChosen(next);
                      }}
                    />
                    <span className={styles.rowTitle}>{r.title}</span>
                    <span className={styles.rowPath}>{r.problem ?? r.nodes + ' boxes · ' + r.connectors + ' connectors'}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.toolbar}>
            <label className={styles.dim}>
              Into{' '}
              <select value={vault} onChange={(e) => setVault(e.target.value)} data-testid="recap-vault">
                {writable.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <span className={styles.grow} />
            <button type="button" onClick={props.onClose}>
              Cancel
            </button>
            <button type="button" className="primary" disabled={busy || !vault || chosen.size === 0} onClick={() => void run()} data-testid="recap-run">
              {busy ? 'Importing…' : 'Import ' + chosen.size + ' recap' + (chosen.size === 1 ? '' : 's')}
            </button>
          </div>
          {error && <p className={styles.problem}>{error}</p>}
        </>
      )}
      {results && (
        <>
          <ul className={styles.list} data-testid="recap-results">
            {results.map((r) => (
              <li key={r.folder} className={styles.resultRow} data-outcome={r.outcome}>
                <strong>{r.title}</strong>{' '}
                {r.outcome === 'made' && (
                  <span>
                    → {r.map}: {r.pagesMade} new page{r.pagesMade === 1 ? '' : 's'}
                    {r.pagesUsed ? ', ' + r.pagesUsed + ' already there' : ''}
                    {r.pictures ? ', ' + r.pictures + ' picture' + (r.pictures === 1 ? '' : 's') : ''}
                  </span>
                )}
                {r.outcome === 'already' && <span>was already brought across ({r.map}); left as it is</span>}
                {r.outcome === 'failed' && <span className={styles.problem}>not imported: {r.reason}</span>}
              </li>
            ))}
          </ul>
          <div className={styles.toolbar}>
            <span className={styles.grow} />
            <button type="button" className="primary" onClick={props.onClose} data-testid="recap-done">
              Done
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
