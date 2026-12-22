import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import {
  buildTree,
  cleanRel,
  entryName,
  folderOf,
  relTime,
  vaultOfEntry,
  type LibraryEntry,
  type TreeFolder
} from '@shared/sessions';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { AskText, Confirm, Dialog } from './Dialog';
import { NewSessionDialog } from './NewSessionDialog';
import styles from './Sessions.module.css';

const READ_ONLY = 'Read-only — this vault or folder cannot be written to';
const LOCK_OPEN = 'M4.5 7V5a3.5 3.5 0 0 1 6.5-1.8M3.5 7h8v6h-8z';
const LOCK_SHUT = 'M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6h-9z';
const DRAG_TYPE = 'application/x-mat-notes-session';

/* Where something is dropped: a vault, and a folder inside it ('' for its top). */
interface Target {
  vaultId: string;
  folder: string;
}

type Ask =
  | { kind: 'rename-session'; entry: LibraryEntry }
  | { kind: 'move-session'; entry: LibraryEntry }
  | { kind: 'new-folder'; vaultId: string; prefix: string }
  | { kind: 'rename-folder'; node: TreeFolder }
  | { kind: 'remove-folder'; node: TreeFolder }
  | { kind: 'delete-session'; entry: LibraryEntry }
  | { kind: 'cross-vault'; entry: LibraryEntry; to: Target };

/*
 * The Sessions sub-tab: every session in every vault, in the folders they sit in on
 * disk. Click to open, drag into a folder, right-click for the rest.
 */
export function SessionsPage() {
  const vaults = useApp((s) => s.vaults);
  const vaultView = useApp((s) => s.prefs.vaultView);
  const s = useSessions();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  /* a ref, not state: re-rendering mid-drag would remount the row and end the drag */
  const dragKey = useRef<string | null>(null);

  /* the list follows the vaults: adding or forgetting one changes which sessions exist */
  useEffect(() => {
    void s.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaults]);

  const first = vaults[0]?.id ?? '';
  const viewing = vaults.length > 1 && vaults.some((v) => v.id === vaultView && v.available) ? vaultView : '';
  const tree = useMemo(
    () => buildTree(s.library, vaults, s.folders, { filter: s.filter, onlyVault: viewing }),
    [s.library, vaults, s.folders, s.filter, viewing]
  );
  const defaultVault = vaults.find((v) => v.isDefault)?.id ?? first;
  const nameOf = (id: string) => vaults.find((v) => v.id === id)?.name ?? 'Vault';
  const writable = (vaultId: string, folder: string) =>
    folder ? (s.access[vaultId]?.[folder] ?? true) : (vaults.find((v) => v.id === vaultId)?.writable ?? true);

  function drop(key: string, to: Target): void {
    const entry = s.library.find((e) => e.key === key);
    if (!entry) return;
    const from = vaultOfEntry(entry, first);
    if (from === to.vaultId) {
      if (folderOf(entry) !== to.folder) void s.setFolder(entry, to.folder);
      return;
    }
    /* the one drag that moves files between vaults, so it asks first */
    setAsk({ kind: 'cross-vault', entry, to });
  }

  function dropProps(to: Target, isRow = false) {
    const inert = () => {
      if (!isRow || !dragKey.current) return false;
      const e = s.library.find((x) => x.key === dragKey.current);
      return !!e && folderOf(e) === to.folder && vaultOfEntry(e, first) === to.vaultId;
    };
    return {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = inert() ? 'none' : 'move';
        if (!inert()) (e.currentTarget as HTMLElement).classList.add(styles.dropInto!);
      },
      onDragLeave: (e: DragEvent) => (e.currentTarget as HTMLElement).classList.remove(styles.dropInto!),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement).classList.remove(styles.dropInto!);
        const key = e.dataTransfer.getData(DRAG_TYPE) || dragKey.current;
        if (key && !inert()) drop(key, to);
      }
    };
  }

  function sessionMenu(entry: LibraryEntry): MenuItem[] {
    const items: MenuItem[] = [
      { label: 'Open', action: () => void s.open(entry) },
      { label: 'Rename…', action: () => setAsk({ kind: 'rename-session', entry }) },
      { label: 'Move to folder…', action: () => setAsk({ kind: 'move-session', entry }) }
    ];
    if (entry.kind === 'file') items.push({ label: 'Locate video…', action: () => void s.relocate(entry) });
    items.push({ label: 'Remove from list', action: () => void s.forget(entry) });
    items.push({ label: 'Delete…', danger: true, action: () => setAsk({ kind: 'delete-session', entry }) });
    return items;
  }

  function folderMenu(n: TreeFolder): MenuItem[] {
    const items: MenuItem[] = [
      { label: n.isVaultRoot ? 'New folder…' : 'New subfolder…', action: () => setAsk({ kind: 'new-folder', vaultId: n.vaultId, prefix: n.folder ? n.folder + '/' : '' }) }
    ];
    if (!n.isVaultRoot) {
      items.push({ label: 'Rename…', action: () => setAsk({ kind: 'rename-folder', node: n }) });
      if (n.count === 0) items.push({ label: 'Remove', danger: true, action: () => setAsk({ kind: 'remove-folder', node: n }) });
    }
    return items;
  }

  function openMenu(e: MouseEvent, items: MenuItem[]): void {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  }

  function row(props: { entry: LibraryEntry; depth: number; owner: Target }) {
    const e = props.entry;
    const meta = [(e.noteCount ?? 0) + ' note' + (e.noteCount === 1 ? '' : 's')];
    if (e.lastOpened) meta.push(relTime(e.lastOpened));
    if (e.customName?.trim()) meta.push(e.label || e.fileName || e.videoId || '');
    if (e.kind === 'file' && !e.filePath) meta.push('pick the file again');
    const open = s.current?.entry.key === e.key;
    return (
      <div
        key={e.key}
        className={`${styles.row} ${e.missing ? styles.missing : ''} ${open ? styles.isOpen : ''}`}
        style={{ paddingLeft: 10 + props.depth * 16 }}
        draggable
        onDragStart={(ev) => {
          ev.dataTransfer.setData(DRAG_TYPE, e.key);
          ev.dataTransfer.effectAllowed = 'move';
          dragKey.current = e.key;
        }}
        onDragEnd={() => (dragKey.current = null)}
        {...dropProps(props.owner, true)}
        onClick={() => void s.open(e)}
        onContextMenu={(ev) => openMenu(ev, sessionMenu(e))}
        data-testid="session-row"
        data-key={e.key}
        role="button"
        tabIndex={0}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') void s.open(e);
        }}
      >
        <span className={`${styles.kind} ${e.kind === 'youtube' ? styles.yt : ''}`}>{e.kind === 'youtube' ? 'YT' : 'FILE'}</span>
        <div className={styles.main}>
          {e.missing && e.filePath && <div className={styles.missingLine}>Video not found at {e.filePath}</div>}
          <div className={styles.label}>{entryName(e)}</div>
          <div className={styles.meta}>{meta.join(' · ')}</div>
        </div>
        {e.missing && (
          <button
            type="button"
            className={styles.act}
            onClick={(ev) => {
              ev.stopPropagation();
              void s.relocate(e);
            }}
            data-testid="locate"
          >
            Locate video
          </button>
        )}
        <button
          type="button"
          className={styles.act}
          title="Rename this session"
          aria-label={'Rename ' + entryName(e)}
          onClick={(ev) => {
            ev.stopPropagation();
            setAsk({ kind: 'rename-session', entry: e });
          }}
        >
          ✎
        </button>
        <button
          type="button"
          className={`${styles.act} ${styles.del}`}
          title="Delete this session and its notes"
          aria-label={'Delete ' + entryName(e)}
          onClick={(ev) => {
            ev.stopPropagation();
            setAsk({ kind: 'delete-session', entry: e });
          }}
        >
          🗑
        </button>
      </div>
    );
  }

  function folderNode(props: { node: TreeFolder; depth: number }) {
    const n = props.node;
    const open = s.filter.trim() ? true : !s.collapsed[n.path];
    const ok = writable(n.vaultId, n.folder);
    const target = { vaultId: n.vaultId, folder: n.folder };
    return (
      <div key={n.path} role="group">
        <div
          className={`${styles.folder} ${n.isVaultRoot ? styles.vaultRoot : ''}`}
          style={{ paddingLeft: 10 + props.depth * 16 }}
          onClick={() => s.toggle(n.path)}
          onContextMenu={(e) => openMenu(e, folderMenu(n))}
          {...dropProps(target)}
          data-testid={n.isVaultRoot ? 'vault-row' : 'folder-row'}
          data-folder={n.folder}
          data-vault={n.vaultId}
          role="button"
          aria-expanded={open}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter') s.toggle(n.path);
          }}
        >
          <span className={styles.caret}>{open ? '▾' : '▸'}</span>
          <span className={styles.folderName}>{n.name}</span>
          <span className={styles.count}>{n.count}</span>
          <span className={`${styles.badge} ${ok ? '' : styles.readOnly}`} title={ok ? 'You can add and edit notes here' : READ_ONLY}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d={ok ? LOCK_OPEN : LOCK_SHUT} />
            </svg>
          </span>
          {!n.isVaultRoot && (
            <button
              type="button"
              className={styles.act}
              title="Rename this folder"
              aria-label={'Rename folder ' + n.name}
              onClick={(e) => {
                e.stopPropagation();
                setAsk({ kind: 'rename-folder', node: n });
              }}
            >
              ✎
            </button>
          )}
        </div>
        {open && (
          <>
            {n.folders.map((k) => folderNode({ node: k, depth: props.depth + 1 }))}
            {n.sessions.map((e) => row({ entry: e, depth: props.depth + 1, owner: target }))}
          </>
        )}
      </div>
    );
  }

  const empty = !tree.folders.length && !tree.loose.length;

  return (
    <div className={styles.page}>
      <div className={styles.toolbar}>
        <button type="button" className="primary" onClick={() => s.setNewOpen(true)} data-testid="new-session">
          New session
        </button>
        <button type="button" onClick={() => setAsk({ kind: 'new-folder', vaultId: defaultVault, prefix: '' })} data-testid="new-folder">
          New folder
        </button>
        <button type="button" onClick={() => useApp.getState().setImportOpen(true)} title="Copy sessions across from Video Notes" data-testid="open-import">
          Import from Video Notes…
        </button>
        <input
          type="text"
          className={styles.filter}
          placeholder="Find a session or folder"
          value={s.filter}
          onChange={(e) => s.setFilter(e.target.value)}
          aria-label="Find a session or folder"
          data-testid="session-filter"
        />
      </div>

      <div className={styles.tree} data-testid="sessions-tree">
        {empty && (
          <p className={styles.empty}>
            {s.filter.trim() ? 'No session matches “' + s.filter.trim() + '”.' : 'Nothing yet. Start a new session with a video or a YouTube link.'}
          </p>
        )}
        {tree.folders.map((n) => folderNode({ node: n, depth: 0 }))}
        {tree.loose.length > 0 && tree.folders.length > 0 && (
          <div className={`${styles.folder} ${styles.loose}`} {...dropProps({ vaultId: first, folder: '' })} data-testid="loose-row">
            Not in a folder
          </div>
        )}
        {tree.loose.map((e) => row({ entry: e, depth: 0, owner: { vaultId: first, folder: '' } }))}
      </div>

      {s.newOpen && <NewSessionDialog />}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {ask && <AskDialog ask={ask} close={() => setAsk(null)} nameOf={nameOf} />}
    </div>
  );
}

/* The dialogs the tree asks through. */
function AskDialog(props: { ask: Ask; close: () => void; nameOf: (id: string) => string }) {
  const { ask, close, nameOf } = props;
  const s = useSessions();
  const vaults = useApp((st) => st.vaults);
  const first = vaults[0]?.id ?? '';

  switch (ask.kind) {
    case 'rename-session':
      return (
        <AskText
          title="Rename session"
          hint="Leave it empty to go back to the video's own name."
          value={entryName(ask.entry)}
          maxLength={80}
          testId="rename-session"
          onCancel={close}
          onSave={(name) => {
            void s.rename(ask.entry, name);
            close();
          }}
        />
      );
    case 'move-session':
      return <MoveDialog entry={ask.entry} close={close} />;
    case 'new-folder':
      return (
        <AskText
          title={ask.prefix ? 'New subfolder' : 'New folder'}
          hint={'Made in ' + nameOf(ask.vaultId) + '. Use / to nest, as in “Competition 2026/Nationals”.'}
          value={ask.prefix}
          testId="new-folder-dialog"
          onCancel={close}
          onSave={(text) => {
            const rel = cleanRel(text);
            if (rel) void s.createFolder(ask.vaultId, rel);
            close();
          }}
        />
      );
    case 'rename-folder': {
      const was = ask.node.folder;
      const parent = was.split('/').slice(0, -1).join('/');
      return (
        <AskText
          title="Rename folder"
          value={ask.node.name}
          testId="rename-folder"
          onCancel={close}
          onSave={(text) => {
            const leaf = cleanRel(text).replace(/\//g, ' ');
            if (leaf && leaf !== ask.node.name) void s.renameFolder(ask.node.vaultId, was, parent ? parent + '/' + leaf : leaf);
            close();
          }}
        />
      );
    }
    case 'remove-folder':
      return (
        <Confirm
          title={'Remove “' + ask.node.name + '”?'}
          message="It is empty, so nothing else goes with it."
          yes="Remove"
          onNo={close}
          onYes={() => {
            void s.removeFolder(ask.node.vaultId, ask.node.folder);
            close();
          }}
        />
      );
    case 'delete-session': {
      const n = ask.entry.noteCount ?? 0;
      return (
        <Confirm
          title={'Delete “' + entryName(ask.entry) + '”?'}
          message={
            'Its ' +
            (n ? n + ' note' + (n === 1 ? '' : 's') : 'notes') +
            ' go to the Recycle Bin, where you can restore them. If the vault is shared, only the notes you wrote go; the other coaches keep theirs.'
          }
          yes="Delete"
          danger
          onNo={close}
          onYes={() => {
            void s.trash(ask.entry);
            close();
          }}
        />
      );
    }
    case 'cross-vault': {
      const from = vaultOfEntry(ask.entry, first);
      return (
        <Confirm
          title={'Move “' + entryName(ask.entry) + '”?'}
          message={'From ' + nameOf(from) + ' to ' + nameOf(ask.to.vaultId) + '. Its notes move with it, including any other coach’s.'}
          yes="Move it"
          onNo={close}
          onYes={() => {
            void s.moveToVault(ask.entry, ask.to.vaultId, ask.to.folder);
            close();
          }}
        />
      );
    }
  }
}

/* Move to folder: the folders of the session's own vault, or a new one. */
function MoveDialog(props: { entry: LibraryEntry; close: () => void }) {
  const s = useSessions();
  const first = useApp((st) => st.vaults[0]?.id ?? '');
  const vaultId = vaultOfEntry(props.entry, first);
  const [folder, setFolder] = useState(folderOf(props.entry));
  const [typed, setTyped] = useState('');
  const NEW = '\u0000new';
  return (
    <Dialog title="Move to folder" onClose={props.close} testId="move-session">
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          const to = folder === NEW ? cleanRel(typed) : folder;
          if (folder === NEW && !to) return;
          void (async () => {
            if (folder === NEW) await s.createFolder(vaultId, to);
            await s.setFolder(props.entry, to);
          })();
          props.close();
        }}
      >
        <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder">
          <option value="">Not in a folder</option>
          {(s.folders[vaultId] ?? []).map((f) => (
            <option key={f} value={f}>
              {f.split('/').join(' / ')}
            </option>
          ))}
          <option value={NEW}>New folder…</option>
        </select>
        {folder === NEW && (
          <input type="text" autoFocus placeholder="Folder name" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="New folder name" />
        )}
        <div className={styles.actions}>
          <button type="button" onClick={props.close}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Move
          </button>
        </div>
      </form>
    </Dialog>
  );
}
