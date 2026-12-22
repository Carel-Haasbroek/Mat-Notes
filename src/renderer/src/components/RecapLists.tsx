import { useEffect, useState } from 'react';
import type { MapRead, SystemsFile, VaultInfo } from '@shared/api';
import { titleProblem } from '@shared/pages';
import { useApp } from '../state/app';
import { shownVaults, targetVault, useSystems } from '../state/systems';
import { AskText } from './Dialog';
import { RecapImportDialog } from './RecapImportDialog';
import styles from './Recap.module.css';

/*
 * The Recap tool's Maps and Pages sub-tabs: what each vault's Systems folder holds.
 * Every map and page is a plain file there, so Obsidian sees the same list.
 */

const when = (ms: number) =>
  ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

function useShown(active: boolean) {
  const vaults = useApp((s) => s.vaults);
  const view = useApp((s) => s.prefs.vaultView);
  const refresh = useSystems((s) => s.refresh);
  useEffect(() => {
    if (active) void refresh();
  }, [active, vaults, refresh]);
  return { vaults, view, shown: shownVaults(vaults, view) };
}

function VaultHead(props: { vault: VaultInfo; count: number; noun: string; several: boolean }) {
  if (!props.several) return null;
  return (
    <h3 className={styles.vaultHead}>
      {props.vault.name}
      <span className={styles.count}>
        {props.count} {props.noun}
        {props.count === 1 ? '' : 's'}
      </span>
    </h3>
  );
}

export function MapsPage(props: { active: boolean }) {
  const { vaults, view, shown } = useShown(props.active);
  const byVault = useSystems((s) => s.byVault);
  const createMap = useSystems((s) => s.createMap);
  const openMap = useSystems((s) => s.openMap);
  const notify = useApp((s) => s.notify);
  const [asking, setAsking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [picked, setPicked] = useState<{ vault: string; path: string } | null>(null);
  const [read, setRead] = useState<MapRead | { error: string } | null>(null);
  const target = targetVault(vaults, view);

  useEffect(() => {
    setRead(null);
    if (picked) void window.matNotes.systems.readMap(picked.vault, picked.path).then(setRead);
  }, [picked]);

  const total = shown.reduce((n, v) => n + (byVault[v.id]?.maps.length ?? 0), 0);

  return (
    <div className={styles.page}>
      <div className={styles.listCol}>
        <div className={styles.toolbar}>
          <button
            type="button"
            className="primary"
            disabled={!target}
            title={target ? 'A new map in “' + target.name + '”' : 'No vault you can write to is there'}
            onClick={() => setAsking(true)}
            data-testid="new-map"
          >
            New map
          </button>
          <button type="button" disabled={!target} onClick={() => setImporting(true)} data-testid="open-recap-import">
            Import from Recap Tool…
          </button>
          {target && shown.length > 1 && <span className={styles.dim}>New maps go into “{target.name}”.</span>}
        </div>

        {total === 0 && (
          <div className={styles.empty} data-testid="maps-empty">
            <p>No maps yet.</p>
            <p className={styles.dim}>
              A map is a .canvas file in the vault’s Systems folder, so Obsidian opens it too. Each technique on it is a page of its own.
            </p>
          </div>
        )}

        {shown.map((v) => {
          const maps = byVault[v.id]?.maps ?? [];
          if (!maps.length) return null;
          return (
            <section key={v.id} data-testid="maps-vault" data-vault-id={v.id}>
              <VaultHead vault={v} count={maps.length} noun="map" several={shown.length > 1} />
              <ul className={styles.list}>
                {maps.map((m: SystemsFile) => (
                  <li key={m.path}>
                    <button
                      type="button"
                      className={`${styles.row} ${picked?.vault === v.id && picked.path === m.path ? styles.selected : ''}`}
                      onClick={() => setPicked({ vault: v.id, path: m.path })}
                      onDoubleClick={() => openMap(v.id, m.path)}
                      data-testid="map-row"
                      data-path={m.path}
                    >
                      <span className={styles.rowTitle}>{m.title}</span>
                      <span className={styles.rowPath}>{m.path}</span>
                      <span className={styles.rowWhen}>{when(m.modified)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <aside className={styles.side} data-testid="map-details">
        {!picked && <p className={styles.dim}>Pick a map to see what it holds.</p>}
        {picked && read && 'error' in read && <p className={styles.problem}>This map can’t be read: {read.error}</p>}
        {picked && read && !('error' in read) && (
          <>
            <h3 className={styles.sideTitle}>{read.title}</h3>
            <p className={styles.dim} data-testid="map-counts">
              {read.canvas.nodes.length} node{read.canvas.nodes.length === 1 ? '' : 's'} · {read.canvas.edges.length} connector
              {read.canvas.edges.length === 1 ? '' : 's'}
            </p>
            {read.problems.length > 0 && (
              <ul className={styles.problems} data-testid="map-problems">
                {read.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
            <div className={styles.toolbar}>
              <button type="button" className="primary" onClick={() => openMap(picked.vault, picked.path)} data-testid="open-map">
                Open map
              </button>
              <button type="button" onClick={() => void window.matNotes.systems.reveal(picked.vault)}>
                Show in folder
              </button>
            </div>
          </>
        )}
      </aside>

      {importing && <RecapImportDialog onClose={() => setImporting(false)} />}
      {asking && target && (
        <AskText
          title="New map"
          hint={'A map in “' + target.name + '”. Name it after what it covers, e.g. “Side control”.'}
          value=""
          maxLength={120}
          testId="new-map-dialog"
          onCancel={() => setAsking(false)}
          onSave={(name) => {
            const problem = titleProblem(name);
            if (problem) {
              notify(problem);
              return;
            }
            setAsking(false);
            void createMap(target.id, name).then((path) => {
              if (path) {
                setPicked({ vault: target.id, path });
                openMap(target.id, path);
              }
            });
          }}
        />
      )}
    </div>
  );
}

export function PagesPage(props: { active: boolean }) {
  const { shown } = useShown(props.active);
  const byVault = useSystems((s) => s.byVault);
  const picked = useSystems((s) => s.page);
  const setPicked = (p: { vault: string; path: string }) => useSystems.getState().openPage(p.vault, p.path);
  const [text, setText] = useState<{ title: string; text: string } | { error: string } | null>(null);

  useEffect(() => {
    setText(null);
    if (picked) void window.matNotes.systems.readPage(picked.vault, picked.path).then(setText);
  }, [picked]);

  const total = shown.reduce((n, v) => n + (byVault[v.id]?.pages.length ?? 0), 0);

  return (
    <div className={styles.page}>
      <div className={styles.listCol}>
        {total === 0 && (
          <div className={styles.empty} data-testid="pages-empty">
            <p>No pages yet.</p>
            <p className={styles.dim}>Each technique you put on a map gets a page here: a markdown file in the vault’s Systems folder.</p>
          </div>
        )}
        {shown.map((v) => {
          const pages = byVault[v.id]?.pages ?? [];
          if (!pages.length) return null;
          return (
            <section key={v.id}>
              <VaultHead vault={v} count={pages.length} noun="page" several={shown.length > 1} />
              <ul className={styles.list}>
                {pages.map((p) => (
                  <li key={p.path}>
                    <button
                      type="button"
                      className={`${styles.row} ${picked?.vault === v.id && picked.path === p.path ? styles.selected : ''}`}
                      onClick={() => setPicked({ vault: v.id, path: p.path })}
                      data-testid="page-row"
                      data-path={p.path}
                    >
                      <span className={styles.rowTitle}>{p.title}</span>
                      <span className={styles.rowPath}>{p.path}</span>
                      <span className={styles.rowWhen}>{when(p.modified)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <aside className={styles.side} data-testid="page-details">
        {!picked && <p className={styles.dim}>Pick a page to read it.</p>}
        {picked && text && 'error' in text && <p className={styles.problem}>This page can’t be read: {text.error}</p>}
        {picked && text && !('error' in text) && (
          <>
            <h3 className={styles.sideTitle}>{text.title}</h3>
            {text.text.trim() ? (
              <pre className={styles.pageText} data-testid="page-text">
                {text.text}
              </pre>
            ) : (
              <p className={styles.dim} data-testid="page-text">
                Nothing written yet. Writing pages comes in a later update; for now they can be written in Obsidian.
              </p>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
