import { useEffect, useMemo, useRef, useState } from 'react';
import type { VaultInfo } from '@shared/api';
import { buildTree, filterTree, foldersAbove, type TreeFile, type TreeFolder } from '@shared/fileTree';
import { isKey } from '@shared/help';
import { useApp } from '../state/app';
import { useSystems } from '../state/systems';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { AskText } from './Dialog';
import styles from './SystemsTree.module.css';

/*
 * Everything in each vault's Systems folder as a tree, the way Obsidian's file explorer
 * shows it: folders that fold, pages, maps, pictures and clips. Right-click for more;
 * drag a file or folder onto a folder to move it. Nothing is ever overwritten, and
 * "Move to bin" puts it in the vault's .trash (Obsidian's bin), with an Undo.
 */

export interface Picked {
  vault: string;
  file: TreeFile;
}

type Row =
  | { type: 'vault'; key: string; vault: VaultInfo; depth: 0; open: boolean }
  | { type: 'folder'; key: string; vault: VaultInfo; depth: number; folder: TreeFolder; open: boolean }
  | { type: 'file'; key: string; vault: VaultInfo; depth: number; file: TreeFile };

type Ask =
  | { kind: 'page'; vault: string; folder: string }
  | { kind: 'folder'; vault: string; parent: string }
  | { kind: 'rename'; vault: string; path: string; name: string; ext: string; page: boolean };

const DRAG = 'application/x-mat-notes-path';
const ICON: Record<TreeFile['kind'], string> = { page: '📄', map: '🗺', picture: '🖼', video: '🎞', other: '📎' };

export function SystemsTree(props: { vaults: VaultInfo[]; filter: string; picked: { vault: string; path: string } | null; onPick: (p: Picked) => void }) {
  const byVault = useSystems((s) => s.byVault);
  const treeOpen = useApp((s) => s.prefs.treeOpen);
  const setPrefs = useApp((s) => s.setPrefs);
  const notify = useApp((s) => s.notify);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const several = props.vaults.length > 1;
  const filtering = !!props.filter.trim();

  /* open is remembered per folder; a vault is open unless closed */
  const isOpen = (vault: string, path: string): boolean => (path ? !!treeOpen[vault + '|' + path] : !treeOpen[vault + '|!']);
  const setOpen = (vault: string, path: string, open: boolean): void => {
    const key = path ? vault + '|' + path : vault + '|!';
    const want = path ? open : !open;
    if (!!treeOpen[key] === want) return;
    const next = { ...useApp.getState().prefs.treeOpen };
    if (want) next[key] = true;
    else delete next[key];
    void setPrefs({ treeOpen: next });
  };

  /* the open file's folders open on their own, so it can be seen */
  useEffect(() => {
    if (!props.picked) return;
    const want = foldersAbove(props.picked.path).map((f) => props.picked!.vault + '|' + f);
    const now = useApp.getState().prefs.treeOpen;
    if (want.every((k) => now[k]) && !now[props.picked.vault + '|!']) return;
    const next = { ...now };
    for (const k of want) next[k] = true;
    delete next[props.picked.vault + '|!'];
    void setPrefs({ treeOpen: next });
  }, [props.picked?.vault, props.picked?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const v of props.vaults) {
      const listing = byVault[v.id];
      if (!listing) continue;
      const tree = filterTree(buildTree(listing), props.filter);
      if (!tree) continue;
      const base = several ? 1 : 0;
      const vaultOpen = filtering || isOpen(v.id, '');
      if (several) out.push({ type: 'vault', key: v.id + '|', vault: v, depth: 0, open: vaultOpen });
      if (!vaultOpen) continue;
      const walk = (d: TreeFolder, depth: number): void => {
        for (const f of d.folders) {
          const open = filtering || isOpen(v.id, f.path);
          out.push({ type: 'folder', key: v.id + '|' + f.path + '/', vault: v, depth, folder: f, open });
          if (open) walk(f, depth + 1);
        }
        for (const f of d.files) out.push({ type: 'file', key: v.id + '|' + f.path, vault: v, depth, file: f });
      };
      walk(tree, base);
    }
    return out;
  }, [props.vaults, byVault, props.filter, treeOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = (): Promise<void> => useSystems.getState().refresh();
  const writable = (vault: string): boolean => !!byVault[vault]?.writable;

  /* the open page follows its file when that is renamed or moved */
  const followed = (vault: string, from: string, to: string): void => {
    const page = useSystems.getState().page;
    if (page?.vault !== vault) return;
    if (page.path === from) useSystems.setState({ page: { vault, path: to } });
    else if (page.path.startsWith(from + '/')) useSystems.setState({ page: { vault, path: to + page.path.slice(from.length) } });
  };

  const move = async (vault: string, path: string, toFolder: string): Promise<void> => {
    const r = await window.matNotes.systems.movePath(vault, path, toFolder);
    if (!r.ok) return notify(r.reason);
    followed(vault, path, r.path);
    if (toFolder) setOpen(vault, toFolder, true);
    await refresh();
  };

  const bin = async (vault: string, path: string, name: string): Promise<void> => {
    const r = await window.matNotes.systems.binPath(vault, path);
    if (!r.ok) return notify(r.reason);
    const page = useSystems.getState().page;
    if (page?.vault === vault && (page.path === path || page.path.startsWith(path + '/'))) useSystems.setState({ page: null });
    await refresh();
    notify('Moved “' + name + '” to the bin.', {
      label: 'Undo',
      run: () =>
        void window.matNotes.systems.unbinPath(vault, r.binned, r.from).then(async (back) => {
          if (!back.ok) notify(back.reason);
          await refresh();
        })
    });
  };

  const openInObsidian = async (vault: string, path: string): Promise<void> => {
    if (!(await window.matNotes.systems.openInObsidian(vault, path)))
      notify('Obsidian isn’t installed on this computer, so the file can’t be opened there.');
  };

  const choose = (row: Row): void => {
    if (row.type === 'file') props.onPick({ vault: row.vault.id, file: row.file });
    else if (row.type === 'folder') setOpen(row.vault.id, row.folder.path, !row.open);
    else setOpen(row.vault.id, '', !row.open);
  };

  const renameAsk = (vault: string, path: string, file: TreeFile | null): Ask => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const ext = file && (file.kind === 'page' || file.kind === 'map') ? name.slice(name.lastIndexOf('.')) : '';
    return { kind: 'rename', vault, path, name: ext ? name.slice(0, -ext.length) : name, ext, page: file?.kind === 'page' };
  };

  const menuFor = (row: Row): MenuItem[] => {
    const v = row.vault.id;
    const can = writable(v);
    const items: MenuItem[] = [];
    if (row.type === 'file') {
      const f = row.file;
      items.push({ label: f.kind === 'map' ? 'Open the map' : f.kind === 'page' ? 'Open the page' : 'Show it', action: () => props.onPick({ vault: v, file: f }) });
      if (f.kind === 'page' || f.kind === 'map') items.push({ label: 'Open in Obsidian', action: () => void openInObsidian(v, f.path) });
      items.push({ label: 'Show in folder', action: () => void window.matNotes.systems.revealPath(v, f.path) });
      if (can) {
        items.push({ label: 'Rename…', action: () => setAsk(renameAsk(v, f.path, f)) });
        items.push({ label: 'Move to bin', danger: true, action: () => void bin(v, f.path, f.title) });
      }
    } else {
      const folder = row.type === 'folder' ? row.folder.path : '';
      if (can) {
        items.push({ label: 'New page here…', action: () => setAsk({ kind: 'page', vault: v, folder }) });
        items.push({ label: 'New folder here…', action: () => setAsk({ kind: 'folder', vault: v, parent: folder }) });
      }
      if (row.type === 'folder') {
        items.push({ label: 'Show in folder', action: () => void window.matNotes.systems.revealPath(v, folder) });
        if (can) {
          items.push({ label: 'Rename…', action: () => setAsk(renameAsk(v, folder, null)) });
          items.push({ label: 'Move to bin', danger: true, action: () => void bin(v, folder, row.folder.name) });
        }
      } else items.push({ label: 'Open the Systems folder', action: () => void window.matNotes.systems.reveal(v) });
    }
    return items;
  };

  /* ---------- keys: up and down through the rows, right and left to open and close ---------- */
  const onKeyDown = (e: React.KeyboardEvent): void => {
    const els = [...(box.current?.querySelectorAll<HTMLButtonElement>('[data-row]') ?? [])];
    const at = els.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const row = rows[at];
    if (!row) return;
    const focus = (i: number): void => els[Math.max(0, Math.min(els.length - 1, i))]?.focus();
    if (isKey(e, 'tree.down')) focus(at + 1);
    else if (isKey(e, 'tree.up')) focus(at - 1);
    else if (isKey(e, 'tree.open')) {
      if (row.type !== 'file' && !row.open) choose(row);
      else focus(at + 1);
    } else if (isKey(e, 'tree.close')) {
      if (row.type !== 'file' && row.open) choose(row);
      else {
        /* up to the folder it is in */
        for (let i = at - 1; i >= 0; i--) if (rows[i]!.depth < row.depth) return focus(i);
      }
    } else if (isKey(e, 'tree.rename') && row.type !== 'vault' && writable(row.vault.id)) {
      setAsk(renameAsk(row.vault.id, row.type === 'file' ? row.file.path : row.folder.path, row.type === 'file' ? row.file : null));
    } else if (isKey(e, 'tree.bin') && row.type !== 'vault' && writable(row.vault.id)) {
      if (row.type === 'file') void bin(row.vault.id, row.file.path, row.file.title);
      else void bin(row.vault.id, row.folder.path, row.folder.name);
    } else return;
    e.preventDefault();
  };

  const selectedKey = props.picked ? props.picked.vault + '|' + props.picked.path : '';

  return (
    <div ref={box} className={styles.tree} role="tree" onKeyDown={onKeyDown} data-testid="systems-tree">
      {rows.map((row) => {
        const target = row.type === 'file' ? null : row.type === 'folder' ? row.folder.path : '';
        const droppable = target !== null && writable(row.vault.id);
        const path = row.type === 'file' ? row.file.path : row.type === 'folder' ? row.folder.path : '';
        return (
          <button
            key={row.key}
            type="button"
            role="treeitem"
            aria-expanded={row.type === 'file' ? undefined : row.open}
            aria-level={row.depth + 1}
            data-row
            className={[
              styles.row,
              row.type === 'vault' ? styles.vaultRow : '',
              row.key === selectedKey ? styles.selected : '',
              dropOn === row.key ? styles.dropOn : ''
            ].join(' ')}
            style={{ paddingLeft: 8 + row.depth * 16 }}
            title={path || row.vault.name}
            onClick={() => choose(row)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, items: menuFor(row) });
            }}
            draggable={row.type !== 'vault' && writable(row.vault.id)}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG, JSON.stringify({ vault: row.vault.id, path }));
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!droppable || !e.dataTransfer.types.includes(DRAG)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDropOn(row.key);
            }}
            onDragLeave={() => setDropOn((k) => (k === row.key ? null : k))}
            onDrop={(e) => {
              setDropOn(null);
              if (!droppable) return;
              e.preventDefault();
              try {
                const from = JSON.parse(e.dataTransfer.getData(DRAG)) as { vault: string; path: string };
                if (from.vault !== row.vault.id) return notify('Files move within one vault; copy across in Explorer instead.');
                void move(from.vault, from.path, target);
              } catch {
                /* not a row from this tree */
              }
            }}
            data-testid={row.type === 'file' ? (row.file.kind === 'page' ? 'page-row' : 'tree-file') : row.type === 'folder' ? 'tree-folder' : 'tree-vault'}
            data-path={path}
          >
            {row.type === 'file' ? (
              <>
                <span className={styles.twisty} aria-hidden="true" />
                <span className={styles.icon} aria-hidden="true">
                  {ICON[row.file.kind]}
                </span>
                <span className={styles.name}>{row.file.title}</span>
              </>
            ) : (
              <>
                <span className={styles.twisty} aria-hidden="true">
                  {row.open ? '▾' : '▸'}
                </span>
                <span className={styles.name}>{row.type === 'folder' ? row.folder.name : row.vault.name}</span>
              </>
            )}
          </button>
        );
      })}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}

      {ask?.kind === 'page' && (
        <AskText
          title="New page"
          hint={'A technique, position or idea, as a Markdown file in ' + (ask.folder ? '“' + ask.folder + '”' : 'the Systems folder') + '.'}
          value=""
          testId="tree-new-page"
          onCancel={() => setAsk(null)}
          onSave={async (title) => {
            const a = ask;
            setAsk(null);
            const r = await window.matNotes.systems.ensurePage(a.vault, title, a.folder);
            if (!r.ok) return notify('That page can’t be made: ' + r.reason);
            if (!r.created) notify('“' + title.trim() + '” already exists; here it is.');
            await refresh();
            useSystems.getState().openPage(a.vault, r.path);
          }}
        />
      )}
      {ask?.kind === 'folder' && (
        <AskText
          title="New folder"
          hint={'Inside ' + (ask.parent ? '“' + ask.parent + '”' : 'the Systems folder') + '. Obsidian shows it too.'}
          value=""
          testId="tree-new-folder"
          onCancel={() => setAsk(null)}
          onSave={async (name) => {
            const a = ask;
            setAsk(null);
            const r = await window.matNotes.systems.createFolder(a.vault, a.parent, name);
            if (!r.ok) return notify(r.reason);
            if (a.parent) setOpen(a.vault, a.parent, true);
            await refresh();
          }}
        />
      )}
      {ask?.kind === 'rename' && (
        <AskText
          title="Rename"
          hint={
            ask.page
              ? 'Links written with the old name ([[' + ask.name + ']]) aren’t changed, so update them in the pages that use it.'
              : 'Nothing is replaced: a name already used here is refused.'
          }
          value={ask.name}
          testId="tree-rename"
          onCancel={() => setAsk(null)}
          onSave={async (name) => {
            const a = ask;
            setAsk(null);
            if (name.trim() === a.name) return;
            const r = await window.matNotes.systems.renamePath(a.vault, a.path, name.trim() + a.ext);
            if (!r.ok) return notify(r.reason);
            followed(a.vault, a.path, r.path);
            await refresh();
          }}
        />
      )}
    </div>
  );
}
