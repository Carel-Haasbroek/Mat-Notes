import { create } from 'zustand';
import type { MatNotesApi, VideoFile } from '@shared/api';
import {
  LIB_KEY,
  clipKey,
  entryName,
  fileKey,
  folderOf,
  fmt,
  parseLibrary,
  renameFolderIn,
  touchLibrary,
  vaultOf,
  vaultOfEntry,
  youtubeKey,
  type LibraryEntry,
  type Segment,
  type SourceInfo
} from '@shared/sessions';
import type { Note } from '@shared/notes';
import { useApp } from './app';

/*
 * Match review's sessions: the library index, the folders in each vault, and the
 * session that is open. Every change to the library is saved whole, as Video Notes
 * does; the main process splits it back into each vault's own file.
 */

export interface OpenSession {
  entry: LibraryEntry;
  /** the video file, ready to stream; absent for YouTube */
  video?: VideoFile;
}

export interface NewSessionPlace {
  vaultId: string;
  folder: string;
  name: string;
}

export interface SessionsState {
  library: LibraryEntry[];
  /** true once the list has been read from the vaults; nothing saves it before then */
  loaded: boolean;
  /** the open session's notes, as the Review page last read or saved them */
  notes: Note[];
  /** bumped to have the Review page read its notes again (after an import) */
  reloadSeq: number;
  /** a moment another page asked the Review page to show */
  jump: { t: number; seq: number } | null;
  setNotes(key: string, notes: Note[]): void;
  reloadNotes(): void;
  /** shows the Review sub-tab at a moment of the open session */
  requestJump(t: number): void;
  folders: Record<string, string[]>;
  access: Record<string, Record<string, boolean>>;
  current: OpenSession | null;
  filter: string;
  collapsed: Record<string, boolean>;
  newOpen: boolean;

  load(): Promise<void>;
  /** reads the list if nothing has yet, so a change is made to the real list */
  ensureLoaded(): Promise<void>;
  setFilter(q: string): void;
  toggle(path: string): void;
  setNewOpen(open: boolean): void;

  /** asks for a video file and opens it as a session; false if cancelled */
  newFromFile(place: NewSessionPlace): Promise<boolean>;
  /** a YouTube video, or a segment of one */
  newFromYouTube(videoId: string, segment: Segment | null, place: NewSessionPlace): Promise<void>;
  /** opens it and shows it in Review; `stay` opens it without leaving the page shown */
  open(entry: LibraryEntry, opts?: { stay?: boolean }): Promise<void>;
  /** a video file already on this computer (a download), opened as a new session */
  newFromVideo(file: VideoFile, place: NewSessionPlace, opts?: { stay?: boolean }): Promise<void>;
  /** a downloaded copy of a YouTube session's video, for cutting clips from */
  setLocalCopy(key: string, path: string): Promise<void>;
  /** opens a video file on this computer in the Video editor: as the session it already
      belongs to (a YouTube session's downloaded copy, or the same file), or as a new one */
  openVideo(file: VideoFile): Promise<boolean>;
  relocate(entry: LibraryEntry, opts?: { stay?: boolean }): Promise<void>;
  rename(entry: LibraryEntry, name: string): Promise<void>;
  setFolder(entry: LibraryEntry, folder: string): Promise<void>;
  moveToVault(entry: LibraryEntry, vaultId: string, folder: string): Promise<void>;
  forget(entry: LibraryEntry): Promise<void>;
  /** after the open session's notes were saved: its count, and a folder waiting for it */
  noted(key: string, count: number): Promise<void>;
  /** the open session's rotation, remembered with it */
  setRotation(key: string, deg: number): Promise<void>;
  /** YouTube's own title, once the player knows it; a name the user typed still wins */
  retitle(key: string, title: string): Promise<void>;
  trash(entry: LibraryEntry): Promise<void>;

  createFolder(vaultId: string, rel: string): Promise<boolean>;
  renameFolder(vaultId: string, was: string, to: string): Promise<void>;
  removeFolder(vaultId: string, rel: string): Promise<void>;
}

const api = (): MatNotesApi => window.matNotes;
const notify = (text: string) => useApp.getState().notify(text);
const firstVault = () => useApp.getState().vaults[0]?.id ?? '';

export const useSessions = create<SessionsState>((set, get) => {
  let loading: Promise<void> | null = null;
  async function save(library: LibraryEntry[]): Promise<void> {
    /* a list that was never read is not the coach's list: saving it would replace theirs */
    if (!get().loaded) {
      notify('The session list has not been read yet, so nothing was saved. Try again.');
      return;
    }
    set({ library });
    const ok = await api().store.set(LIB_KEY, JSON.stringify(library));
    if (!ok) notify('The session list could not be saved. Is the vault read-only?');
  }

  async function loadFolders(): Promise<void> {
    const vaults = useApp.getState().vaults.filter((v) => v.available);
    const folders: Record<string, string[]> = {};
    const access: Record<string, Record<string, boolean>> = {};
    await Promise.all(
      vaults.map(async (v) => {
        [folders[v.id], access[v.id]] = await Promise.all([api().folders.list(v.id), api().folders.access(v.id)]);
      })
    );
    set({ folders, access });
  }

  /* A folder chosen before the session existed on disk is applied once it does. */
  async function place(entry: LibraryEntry): Promise<void> {
    if (typeof entry.placeIn !== 'string') return;
    if (!(await api().sessions.move(entry.key, entry.placeIn))) return; /* not on disk yet */
    const library = get().library.map((e) => {
      if (e.key !== entry.key) return e;
      const { placeIn: _placed, ...rest } = e;
      return rest as LibraryEntry;
    });
    await save(library);
    await loadFolders();
  }

  /* Registers the session and makes it the open one, then shows it in Review. */
  async function begin(source: SourceInfo, extra: { video?: VideoFile; folder?: string; name?: string; stay?: boolean }): Promise<void> {
    await get().ensureLoaded();
    if (!get().loaded) return;
    const library = touchLibrary(get().library, source, { folder: extra.folder, name: extra.name });
    await save(library);
    const entry = library[0]!;
    set({ current: { entry, video: extra.video } });
    await place(entry);
    if (!extra.stay) useApp.getState().showSubTab('review', 'review');
  }

  function fileSource(file: VideoFile, vaultId: string): SourceInfo {
    return {
      key: fileKey(file.name, file.size, vaultId),
      kind: 'file',
      label: file.name,
      fileName: file.name,
      fileSize: file.size,
      filePath: file.path
    };
  }

  /* Keeps the open session pointing at its current entry after a change to it. */
  function follow(key: string, nextKey = key): void {
    const cur = get().current;
    if (!cur || cur.entry.key !== key) return;
    const entry = get().library.find((e) => e.key === nextKey);
    set({ current: entry ? { ...cur, entry } : null });
  }

  return {
    library: [],
    loaded: false,
    notes: [],
    reloadSeq: 0,
    jump: null,

    setNotes(key, notes) {
      if (get().current?.entry.key === key) set({ notes });
    },

    reloadNotes() {
      set({ reloadSeq: get().reloadSeq + 1 });
    },

    requestJump(t) {
      set({ jump: { t, seq: (get().jump?.seq ?? 0) + 1 } });
      useApp.getState().showSubTab('review', 'review');
    },

    folders: {},
    access: {},
    current: null,
    filter: '',
    collapsed: {},
    newOpen: false,

    async load() {
      const raw = await api().store.get(LIB_KEY);
      set({ library: parseLibrary(raw), loaded: true });
      await loadFolders();
      /* folders chosen for sessions that have since been saved to disk */
      for (const e of get().library.filter((x) => typeof x.placeIn === 'string')) await place(e);
    },

    async ensureLoaded() {
      if (!get().loaded) await (loading ??= get().load().finally(() => (loading = null)));
    },

    setFilter(filter) {
      set({ filter });
    },

    toggle(path) {
      set({ collapsed: { ...get().collapsed, [path]: !get().collapsed[path] } });
    },

    setNewOpen(newOpen) {
      set({ newOpen });
    },

    async newFromFile(placeIn) {
      const file = await api().video.open();
      if (!file) return false;
      await begin(fileSource(file, placeIn.vaultId), { video: file, folder: placeIn.folder, name: placeIn.name });
      return true;
    },

    async newFromYouTube(videoId, segment, placeIn) {
      /* the same video opened again lands on the notes it already has, in its own vault */
      const known = segment ? null : get().library.find((e) => e.key.endsWith('vnotes:yt:' + videoId));
      const vaultId = known ? vaultOf(known.key) || firstVault() : placeIn.vaultId;
      const source: SourceInfo = segment
        ? {
            key: clipKey(videoId, segment.start, segment.end, vaultId),
            kind: 'youtube',
            label: 'Clip · ' + fmt(segment.start) + '–' + fmt(segment.end),
            videoId,
            url: 'https://www.youtube.com/watch?v=' + videoId,
            segment
          }
        : {
            key: youtubeKey(videoId, vaultId),
            kind: 'youtube',
            label: known?.label || 'YouTube · ' + videoId,
            videoId,
            url: 'https://www.youtube.com/watch?v=' + videoId
          };
      await begin(source, { folder: placeIn.folder, name: placeIn.name });
    },

    async open(entry, opts) {
      const stay = !!opts?.stay;
      if (entry.kind === 'youtube' && entry.videoId) {
        await begin(
          {
            key: entry.key,
            kind: 'youtube',
            label: entry.label || 'YouTube · ' + entry.videoId,
            videoId: entry.videoId,
            url: entry.url,
            segment: entry.segment
          },
          { stay }
        );
        return;
      }
      if (entry.filePath) {
        const file = await api().video.stat(entry.filePath);
        if (file) {
          const source = fileSource(file, vaultOfEntry(entry, firstVault()));
          /* same path, but not the same file any more (re-encoded, replaced) */
          if (source.key !== entry.key) notify('That is a different file now, so it opens as a new session.');
          await begin(source, { video: file, stay });
          return;
        }
        /* moved, or its drive is not connected: say which file, and offer to find it */
        await save(get().library.map((e) => (e.key === entry.key ? { ...e, missing: true } : e)));
        notify('“' + entryName(entry) + '”: video not found at ' + entry.filePath);
        return;
      }
      await get().relocate(entry);
    },

    async relocate(entry, opts) {
      const file = await api().video.open();
      if (!file) return;
      const vaultId = vaultOfEntry(entry, firstVault());
      const source = fileSource(file, vaultId);
      /* the key is name + size, so the right file reattaches the notes untouched */
      if (source.key !== entry.key && innerKey(source.key) !== innerKey(entry.key)) {
        notify('That is a different file, so it opens as a new session. “' + entryName(entry) + '” still needs its own video.');
      }
      await begin(source, { video: file, stay: !!opts?.stay });
    },

    async rename(entry, raw) {
      const name = raw.trim();
      const library = get().library.map((e) => {
        if (e.key !== entry.key) return e;
        const next = { ...e };
        /* clearing the name hands it back to the file or video title */
        if (name && name !== (e.label || e.fileName || e.videoId)) next.customName = name;
        else delete next.customName;
        return next;
      });
      await save(library);
      follow(entry.key);
    },

    async setFolder(entry, folder) {
      const library = get().library.map((e) => {
        if (e.key !== entry.key) return e;
        const next: LibraryEntry = { ...e };
        if (folder) next.folder = folder;
        else delete next.folder;
        /* not on disk yet: where it goes when it is follows the latest choice */
        if (typeof next.placeIn === 'string') next.placeIn = folder;
        return next;
      });
      await save(library);
      /* on disk the folder is real: the session's directory moves to match */
      if (typeof entry.placeIn !== 'string') await api().sessions.move(entry.key, folder);
      await loadFolders();
      follow(entry.key);
    },

    async moveToVault(entry, vaultId, folder) {
      const vaults = useApp.getState().vaults;
      const nameOf = (id: string) => vaults.find((v) => v.id === id)?.name ?? 'the vault';
      const r = await api().sessions.toVault(entry.key, vaultId, folder);
      if (!r.ok || !r.key) {
        notify(
          r.reason === 'exists'
            ? nameOf(vaultId) + ' already has that session.'
            : r.reason === 'duplicates'
              ? 'That session has two folders in its vault. Open the vault folder and merge them first.'
              : r.reason === 'missing'
                ? 'That session has nothing saved on disk yet, so there is nothing to move.'
                : 'That could not be moved: ' + (r.reason ?? 'unknown')
        );
        return;
      }
      const library = get().library.map((e) => {
        if (e.key !== entry.key) return e;
        const next: LibraryEntry = { ...e, key: r.key!, vault: vaultId, vaultName: nameOf(vaultId) };
        if (folder) next.folder = folder;
        else delete next.folder;
        return next;
      });
      await save(library);
      await loadFolders();
      follow(entry.key, r.key);
      notify('Moved “' + entryName(entry) + '” to ' + nameOf(vaultId) + '.');
    },

    async noted(key, count) {
      const was = get().library.find((e) => e.key === key);
      if (!was) return;
      if (was.noteCount !== count) {
        await save(get().library.map((e) => (e.key === key ? { ...e, noteCount: count } : e)));
        follow(key);
      }
      /* the session exists on disk now, so a folder chosen for it can be applied */
      const now = get().library.find((e) => e.key === key);
      if (now && typeof now.placeIn === 'string') {
        await place(now);
        follow(key);
      }
    },

    async newFromVideo(file, placeIn, opts) {
      await begin(fileSource(file, placeIn.vaultId), { video: file, folder: placeIn.folder, name: placeIn.name, stay: !!opts?.stay });
    },

    async setLocalCopy(key, path) {
      /* this computer's path, so it goes in this computer's preferences, not the shared list */
      const app = useApp.getState();
      await app.setPrefs({ localCopies: { ...app.prefs.localCopies, [key]: path } });
    },

    async openVideo(file) {
      await get().ensureLoaded();
      const copies = useApp.getState().prefs.localCopies;
      const same = (a: string | null | undefined): boolean => !!a && a.toLowerCase() === file.path.toLowerCase();
      const copyOf = get().library.find((e) => same(copies[e.key]) || (typeof e.localCopy === 'string' && same(e.localCopy)));
      if (copyOf) {
        await get().open(copyOf, { stay: true });
        return true;
      }
      const known = get().library.find((e) => e.kind === 'file' && e.fileName === file.name && e.fileSize === file.size);
      const vaults = useApp.getState().vaults;
      const vault = vaults.find((v) => v.isDefault && v.writable) ?? vaults.find((v) => v.writable);
      const vaultId = known ? vaultOfEntry(known, firstVault()) : vault?.id;
      if (!vaultId) {
        notify('There is no vault you can write to, so a new session can’t be made.');
        return false;
      }
      await begin(fileSource(file, vaultId), { video: file, stay: true });
      return true;
    },

    async setRotation(key, deg) {
      await save(get().library.map((e) => (e.key === key ? { ...e, rotation: deg } : e)));
      follow(key);
    },

    async retitle(key, title) {
      const e = get().library.find((x) => x.key === key);
      /* a segment keeps its "Clip · 1:30–4:00" label: the title would hide which part it is */
      if (!e || e.segment || e.label === title) return;
      await save(get().library.map((x) => (x.key === key ? { ...x, label: title } : x)));
      follow(key);
    },

    async forget(entry) {
      await save(get().library.filter((e) => e.key !== entry.key));
      follow(entry.key, '');
    },

    async trash(entry) {
      const r = await api().sessions.trash(entry.key);
      if (!r.ok) {
        notify(r.reason ?? 'That session could not be deleted.');
        return;
      }
      await save(get().library.filter((e) => e.key !== entry.key));
      await loadFolders();
      follow(entry.key, '');
      notify('Deleted “' + entryName(entry) + '”. Its notes are in the Recycle Bin.');
    },

    async createFolder(vaultId, rel) {
      const ok = await api().folders.create(vaultId, rel);
      if (!ok) notify('That folder could not be made.');
      await loadFolders();
      return ok;
    },

    async renameFolder(vaultId, was, to) {
      if (!(await api().folders.rename(vaultId, was, to))) {
        notify('That folder could not be renamed. Is there one with that name already?');
        return;
      }
      /* the sessions moved with the directory, so their entries follow */
      await save(renameFolderIn(get().library, vaultId, firstVault(), was, to));
      await loadFolders();
    },

    async removeFolder(vaultId, rel) {
      if (!(await api().folders.remove(vaultId, rel))) {
        notify('That folder still has sessions in it.');
        return;
      }
      await loadFolders();
    }
  };
});

function innerKey(key: string): string {
  const i = key.indexOf('|');
  return key.startsWith('vault:') && i > 0 ? key.slice(i + 1) : key;
}

export { folderOf };
