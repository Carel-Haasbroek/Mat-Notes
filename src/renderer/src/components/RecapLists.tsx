import { useEffect, useState } from 'react';
import type { MapRead, SystemsFile, VaultInfo } from '@shared/api';
import { titleProblem } from '@shared/pages';
import { useApp } from '../state/app';
import { shownVaults, targetVault, useSystems } from '../state/systems';
import { AskText } from './Dialog';
import { RecapImportDialog } from './RecapImportDialog';
import { PageEditor } from './PageEditor';
import { SystemsTree, type Picked } from './SystemsTree';
import type { TreeFile } from '@shared/fileTree';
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
                      onDoubleClick={() => useSystems.getState().openBest(v.id, m.path)}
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
              {byVault[picked.vault]?.writable && (
                <button type="button" className="primary" onClick={() => openMap(picked.vault, picked.path)} data-testid="open-map">
                  Edit map
                </button>
              )}
              <button
                type="button"
                className={byVault[picked.vault]?.writable ? '' : 'primary'}
                onClick={() => useSystems.getState().openStudy(picked.vault, picked.path)}
                data-testid="study-map"
              >
                Study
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
  const vaults = useApp((s) => s.vaults);
  const view = useApp((s) => s.prefs.vaultView);
  const notify = useApp((s) => s.notify);
  const setPrefs = useApp((s) => s.setPrefs);
  const byVault = useSystems((s) => s.byVault);
  const picked = useSystems((s) => s.page);
  const [filter, setFilter] = useState('');
  const [asking, setAsking] = useState<'' | 'page' | 'folder'>('');
  /* a picture or clip picked in the tree, shown where a page would be */
  const [preview, setPreview] = useState<{ vault: string; file: TreeFile; url: string | null } | null>(null);
  const target = targetVault(vaults, view);
  const canWrite = !!target && !!byVault[target.id]?.writable;

  const total = shown.reduce((n, v) => {
    const l = byVault[v.id];
    return n + (l ? l.pages.length + l.maps.length + l.files.length + l.folders.length : 0);
  }, 0);

  const pick = async (p: Picked): Promise<void> => {
    const kind = p.file.kind;
    if (kind === 'page') {
      setPreview(null);
      useSystems.getState().openPage(p.vault, p.file.path);
    } else if (kind === 'map') useSystems.getState().openBest(p.vault, p.file.path);
    else if (kind === 'picture' || kind === 'video') {
      useSystems.setState({ page: null });
      setPreview({ vault: p.vault, file: p.file, url: await window.matNotes.systems.fileUrl(p.vault, p.file.path) });
    } else void window.matNotes.systems.revealPath(p.vault, p.file.path);
  };
  const highlighted = preview ? { vault: preview.vault, path: preview.file.path } : picked;

  return (
    <div className={styles.pagesLayout}>
      <div className={styles.listCol}>
        <div className={styles.toolbar}>
          <input type="text" className={styles.filter} placeholder="Find a file" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="pages-filter" />
          <button type="button" className="primary" disabled={!canWrite} onClick={() => setAsking('page')} data-testid="new-page">
            New page
          </button>
          <button type="button" disabled={!canWrite} onClick={() => setAsking('folder')} title="A new folder at the top of the Systems folder" data-testid="new-folder">
            New folder
          </button>
          <button type="button" onClick={() => void setPrefs({ treeOpen: {} })} title="Close every folder" data-testid="tree-collapse">
            Collapse all
          </button>
        </div>
        {total === 0 && (
          <div className={styles.empty} data-testid="pages-empty">
            <p>Nothing here yet.</p>
            <p className={styles.dim}>Each technique you put on a map gets a page here: a Markdown file in the vault’s Systems folder.</p>
          </div>
        )}
        <SystemsTree vaults={shown} filter={filter} picked={highlighted} onPick={(p) => void pick(p)} />
        <p className={styles.dim}>Right-click a file or folder for more. Drag one onto a folder to move it.</p>
      </div>
      <div className={styles.pageCol} data-testid="page-details">
        {!picked && !preview && <p className={styles.dim}>Pick a page to read it.</p>}
        {picked && <PageEditor key={picked.vault + '|' + picked.path} vaultId={picked.vault} path={picked.path} />}
        {preview && (
          <div className={styles.preview} data-testid="file-preview">
            <div className={styles.toolbar}>
              <strong>{preview.file.name}</strong>
              <span className={styles.grow} />
              <button type="button" onClick={() => void window.matNotes.systems.revealPath(preview.vault, preview.file.path)}>
                Show in folder
              </button>
            </div>
            {!preview.url ? (
              <p className={styles.dim}>It can’t be shown; it may have been moved.</p>
            ) : preview.file.kind === 'video' ? (
              <video key={preview.url} src={preview.url} controls playsInline className={styles.previewMedia} />
            ) : (
              <img src={preview.url} alt={preview.file.name} className={styles.previewMedia} />
            )}
          </div>
        )}
      </div>
      {asking && target && (
        <AskText
          title={asking === 'page' ? 'New page' : 'New folder'}
          hint={
            asking === 'page'
              ? 'A technique, position or idea. It’s a Markdown file in “' + target.name + '”’s Systems folder.'
              : 'At the top of “' + target.name + '”’s Systems folder. Right-click a folder to make one inside it.'
          }
          value=""
          testId="page-ask"
          onSave={async (title) => {
            const kind = asking;
            setAsking('');
            if (kind === 'folder') {
              const r = await window.matNotes.systems.createFolder(target.id, '', title);
              if (!r.ok) return notify(r.reason);
              return useSystems.getState().refresh();
            }
            const r = await window.matNotes.systems.ensurePage(target.id, title);
            if (!r.ok) return notify('That page can’t be made: ' + r.reason);
            if (!r.created) notify('“' + title.trim() + '” already exists; here it is.');
            await useSystems.getState().refresh();
            setPreview(null);
            useSystems.getState().openPage(target.id, r.path);
          }}
          onCancel={() => setAsking('')}
        />
      )}
    </div>
  );
}
