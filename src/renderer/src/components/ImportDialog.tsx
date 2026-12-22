import { useEffect, useState } from 'react';
import type { ImportCheckResult, ImportCounts, ImportRunResult } from '@shared/api';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { Dialog } from './Dialog';
import styles from './Shell.module.css';

const ROWS: [keyof ImportCounts, string][] = [
  ['sessions', 'Sessions'],
  ['notes', 'Notes'],
  ['comments', 'Comments'],
  ['drawings', 'Drawings'],
  ['summaries', 'Summaries'],
  ['clips', 'Clips']
];

/*
 * Import from Video Notes: pick a Video Notes vault and a Mat Notes vault, see what each
 * holds, then copy the sessions across. Video Notes' folder is only read; nothing in
 * the Mat Notes vault is overwritten.
 */
export function ImportDialog() {
  const open = useApp((s) => s.importOpen);
  if (!open) return null;
  return <ImportBody />;
}

function ImportBody() {
  const setOpen = useApp((s) => s.setImportOpen);
  const vaults = useApp((s) => s.vaults).filter((v) => v.available && v.writable);
  const [sources, setSources] = useState<{ name: string; path: string; available: boolean }[]>([]);
  const [source, setSource] = useState('');
  const [vaultId, setVaultId] = useState(vaults.find((v) => v.isDefault)?.id ?? vaults[0]?.id ?? '');
  const [check, setCheck] = useState<ImportCheckResult | null>(null);
  const [result, setResult] = useState<ImportRunResult | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.matNotes.importer.sources().then((r) => {
      setSources(r.vaults);
      const first = r.vaults.find((v) => v.available);
      if (first) setSource((s) => s || first.path);
    });
  }, []);

  /* counted again whenever either end changes */
  useEffect(() => {
    setCheck(null);
    setResult(null);
    if (!source || !vaultId) return;
    let gone = false;
    setBusy(true);
    void window.matNotes.importer.check(source, vaultId).then((r) => {
      if (gone) return;
      setCheck(r);
      setBusy(false);
    });
    return () => {
      gone = true;
    };
  }, [source, vaultId]);

  const choose = async () => {
    const p = await window.matNotes.importer.pick();
    if (!p) return;
    if (!sources.some((s) => s.path === p)) setSources((list) => [...list, { name: p, path: p, available: true }]);
    setSource(p);
  };

  const run = async () => {
    setBusy(true);
    const r = await window.matNotes.importer.run(source, vaultId);
    setResult(r);
    setBusy(false);
    await useSessions.getState().load();
    useSessions.getState().reloadNotes();
  };

  const counts = result?.ok !== undefined && result.after ? result : null;
  const nothing = check?.ok && check.source && check.source.sessions === 0;

  return (
    <Dialog title="Import from Video Notes" onClose={() => setOpen(false)} wide testId="import-dialog">
      <p className={styles.hint}>
        Copies Video Notes sessions into a Mat Notes vault, at the same folder paths. Video Notes&apos; folder is only
        read, and nothing already in Mat Notes is overwritten: a session that is in both gets the two merged.
      </p>

      <div className={styles.importGrid}>
        <label htmlFor="import-source">From Video Notes</label>
        <div className={styles.backupRow}>
          <select id="import-source" value={source} onChange={(e) => setSource(e.target.value)} disabled={busy} data-testid="import-source">
            {!sources.length && <option value="">No Video Notes vaults found</option>}
            {sources.map((s) => (
              <option key={s.path} value={s.path} disabled={!s.available}>
                {s.name === s.path ? s.path : s.name + ' — ' + s.path}
                {s.available ? '' : ' (not found)'}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => void choose()} disabled={busy} data-testid="import-choose">
            Choose a folder…
          </button>
        </div>

        <label htmlFor="import-target">Into Mat Notes</label>
        <select id="import-target" value={vaultId} onChange={(e) => setVaultId(e.target.value)} disabled={busy || vaults.length < 2} data-testid="import-target">
          {vaults.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>

      {check && !check.ok && (
        <p className={styles.importProblem} data-testid="import-problem">
          {check.reason}
        </p>
      )}

      {check?.ok && check.source && check.target && (
        <table className={styles.importTable} data-testid="import-counts">
          <thead>
            <tr>
              <th />
              <th>Video Notes</th>
              <th>Mat Notes now</th>
              {counts && <th>Mat Notes after</th>}
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([k, label]) => (
              <tr key={k} data-row={k}>
                <th>{label}</th>
                <td>{check.source![k]}</td>
                <td>{check.target![k]}</td>
                {counts && <td data-testid={'after-' + k}>{counts.after![k]}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {check?.ok && !result && !nothing && (
        <p className={styles.hint} data-testid="import-plan">
          {check.fresh} new {check.fresh === 1 ? 'session' : 'sessions'}
          {check.existing ? ', ' + check.existing + ' already here to merge' : ''}.
        </p>
      )}
      {nothing && <p className={styles.hint}>That folder has no Video Notes sessions in it.</p>}

      {result && (
        <p className={result.ok ? styles.importDone : styles.importProblem} data-testid="import-result">
          {result.ok
            ? 'Done. ' +
              (result.copied ? result.copied + ' files copied' : 'Everything was already here, so nothing was copied') +
              (result.besides ? ', ' + result.besides + ' of them beside a different file of the same name' : '') +
              '. Every note, comment, summary and clip was checked.' +
              (result.stillDeleted ? ' ' + result.stillDeleted + ' deleted in Mat Notes stay deleted.' : '')
            : (result.problem ? 'Stopped after ' + (result.done ?? 0) + ' sessions. ' + result.problem + ' Nothing already in Mat Notes was changed.' : result.reason)}
        </p>
      )}

      <div className={styles.actions}>
        <button type="button" onClick={() => setOpen(false)} data-testid="import-close">
          {result ? 'Close' : 'Cancel'}
        </button>
        {!result && (
          <button type="button" className="primary" disabled={busy || !check?.ok || !!nothing} onClick={() => void run()} data-testid="import-run">
            {busy ? 'Working…' : 'Import'}
          </button>
        )}
      </div>
    </Dialog>
  );
}
