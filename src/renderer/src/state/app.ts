import { create } from 'zustand';
import { isNewer, type MatNotesApi, type VaultInfo, type VideoNotesPrefs } from '@shared/api';
import { NAME_MAX, PREFS_KEY, THEMES, authorFile, backupDue, mergePrefs, parsePrefs, type Prefs } from '@shared/prefs';
import { toolById, type ToolId } from '@shared/tools';

/*
 * The shell's state: this machine's preferences, the vaults, which tool tab is open
 * and which of its sub-tabs. One store for the shell; each tool gets its own later.
 */

export type View = 'home' | ToolId;

export interface Notice {
  id: number;
  text: string;
  /** a button on the notice, such as Undo */
  action?: { label: string; run: () => void };
}

/** the update check: what this copy is, and what GitHub says is newest */
export interface UpdateState {
  current: string;
  /** 'idle' before the first check */
  status: 'idle' | 'checking' | 'latest' | 'newer' | 'failed';
  latest?: string;
  url?: string;
}

export interface AppState {
  ready: boolean;
  update: UpdateState;
  /** asks GitHub once; quiet about failures unless asked by hand */
  checkForUpdate(byHand?: boolean): Promise<void>;
  /** "not now" to the version on offer: it is not offered again */
  dismissUpdate(): Promise<void>;
  helpOpen: boolean;
  setHelpOpen(open: boolean): void;
  prefs: Prefs;
  vaults: VaultInfo[];
  view: View;
  /** tools opened as tabs along the top, in the order they were opened */
  open: ToolId[];
  /** the sub-tab showing in each tool */
  subTab: Partial<Record<ToolId, string>>;
  prefsOpen: boolean;
  /** the name dialog: 'first' cannot be dismissed until a name is given */
  askName: 'first' | 'change' | null;
  notices: Notice[];

  load(): Promise<void>;
  openTool(id: ToolId): void;
  closeTool(id: ToolId): void;
  goHome(): void;
  showSubTab(tool: ToolId, tab: string): void;
  setTheme(theme: string): Promise<void>;
  /** the player's settings: hold time, pause at notes, sound, panels */
  setPlayerPrefs(patch: Partial<Pick<Prefs, 'overlayHold' | 'autoPause' | 'notePanelOpen' | 'hudOpen' | 'volume' | 'muted'>>): Promise<void>;
  /** the Video editor's folders: where downloads and clips go */
  setPrefs(
    patch: Partial<Pick<Prefs, 'downloadDir' | 'clipPlace' | 'clipFolder' | 'localCopies' | 'dismissedUpdate' | 'lastBackup' | 'backupRemindDays' | 'treeOpen'>>
  ): Promise<void>;
  setName(name: string): Promise<boolean>;
  /** takes the name, coach id and look Video Notes was using */
  adoptVideoNotes(p: VideoNotesPrefs): Promise<void>;
  importOpen: boolean;
  setImportOpen(open: boolean): void;
  setPrefsOpen(open: boolean): void;
  setAskName(mode: 'first' | 'change' | null): void;
  refreshVaults(): Promise<void>;
  addVault(): Promise<void>;
  renameVault(id: string, name: string): Promise<void>;
  forgetVault(id: string): Promise<void>;
  makeDefault(id: string): Promise<void>;
  /** the vault picker: '' is all vaults */
  viewVault(id: string): Promise<void>;
  /** a short message; with an action (Undo) it stays a little longer */
  notify(text: string, action?: { label: string; run: () => void }): void;
  dismiss(id: number): void;
}

const api = (): MatNotesApi => window.matNotes;

/* The whole stored prefs object, so a save keeps the fields only Video Notes uses. */
let stored: Record<string, unknown> = {};
let noticeId = 0;

function applyTheme(theme: string): void {
  if (theme) document.documentElement.setAttribute('data-theme', theme);
  else document.documentElement.removeAttribute('data-theme');
}

export const useApp = create<AppState>((set, get) => {
  async function savePrefs(next: Prefs): Promise<void> {
    stored = mergePrefs(stored, next);
    set({ prefs: next });
    await api().store.set(PREFS_KEY, JSON.stringify(stored));
  }

  return {
    ready: false,
    update: { current: '', status: 'idle' },
    helpOpen: false,
    prefs: parsePrefs(null).prefs,
    vaults: [],
    view: 'home',
    open: [],
    subTab: {},
    prefsOpen: false,
    importOpen: false,
    askName: null,
    notices: [],

    async load() {
      const parsed = parsePrefs(await api().store.get(PREFS_KEY));
      stored = parsed.stored;
      applyTheme(parsed.prefs.theme);
      if (parsed.changed) await savePrefs(parsed.prefs);
      else set({ prefs: parsed.prefs });
      /* every save from here on goes into this coach's own files */
      await api().store.setAuthor(authorFile(parsed.prefs.userName, parsed.prefs.authorId));
      await get().refreshVaults();
      set({ ready: true, askName: parsed.prefs.userName ? null : 'first' });
      const info = await api().appInfo();
      set({ update: { ...get().update, current: info.version } });
      /* once each time the app starts, a few seconds in, so it never slows the start */
      setTimeout(() => void get().checkForUpdate(), 4000);
      /* a gentle word about backups, once per start, if one is due */
      setTimeout(() => {
        const due = backupDue(get().prefs);
        if (due === null) return;
        get().notify(due < 0 ? 'No whole-vault backup has been made from this computer yet.' : 'The last whole-vault backup was ' + due + ' days ago.', {
          label: 'Back up…',
          run: () => get().setPrefsOpen(true)
        });
      }, 10000);
    },

    async checkForUpdate(byHand = false) {
      const current = get().update.current || (await api().appInfo()).version;
      set({ update: { ...get().update, current, status: 'checking' } });
      const r = await api()
        .checkUpdate()
        .catch(() => null);
      if (!r) {
        set({ update: { current, status: 'failed' } });
        if (byHand) get().notify('Could not reach GitHub to check for a newer version.');
        return;
      }
      const newer = isNewer(r.latest, current);
      set({ update: { current, status: newer ? 'newer' : 'latest', latest: r.latest, url: r.url } });
      if (byHand && !newer) get().notify('Mat Notes ' + current + ' is the newest version.');
    },

    async dismissUpdate() {
      const latest = get().update.latest;
      if (latest) await savePrefs({ ...get().prefs, dismissedUpdate: latest });
    },

    setHelpOpen(open) {
      set({ helpOpen: open });
    },

    openTool(id) {
      const tool = toolById(id);
      if (!tool?.ready) return;
      const { open, subTab } = get();
      set({
        view: id,
        open: open.includes(id) ? open : [...open, id],
        subTab: subTab[id] ? subTab : { ...subTab, [id]: tool.tabs[0]!.id }
      });
    },

    closeTool(id) {
      const { open, view } = get();
      const rest = open.filter((t) => t !== id);
      set({ open: rest, view: view === id ? (rest[rest.length - 1] ?? 'home') : view });
    },

    goHome() {
      set({ view: 'home' });
    },

    showSubTab(tool, tab) {
      if (!toolById(tool)?.tabs.some((t) => t.id === tab)) return;
      /* shown means in view: a link from another tool opens this one */
      get().openTool(tool);
      set({ subTab: { ...get().subTab, [tool]: tab } });
    },

    async setTheme(theme) {
      applyTheme(theme);
      await savePrefs({ ...get().prefs, theme });
    },

    async setPlayerPrefs(patch) {
      await savePrefs({ ...get().prefs, ...patch });
    },

    async setPrefs(patch) {
      await savePrefs({ ...get().prefs, ...patch });
    },

    async setName(raw) {
      const name = raw.trim().slice(0, NAME_MAX);
      if (!name) return false;
      const prefs = get().prefs;
      const first = !prefs.userName;
      /* notes that predate authorship become this person's, once (Video Notes' rule) */
      await savePrefs({ ...prefs, userName: name, legacyAuthor: prefs.legacyAuthor || name });
      await api().store.setAuthor(authorFile(name, prefs.authorId));
      set({ askName: null });
      if (first) get().notify('Notes you add are signed ' + name + '.');
      return true;
    },

    async adoptVideoNotes(p) {
      const name = p.userName.trim().slice(0, NAME_MAX);
      if (!name) return;
      const prefs = get().prefs;
      /* the same coach id means the notes files copied from Video Notes are this
         coach's own here too, so their notes stay theirs to edit */
      const next = {
        ...prefs,
        userName: name,
        authorId: p.authorId || prefs.authorId,
        legacyAuthor: p.legacyAuthor || prefs.legacyAuthor || name,
        theme: THEMES.some((t) => t.id === p.theme) ? p.theme : prefs.theme
      };
      await savePrefs(next);
      applyTheme(next.theme);
      await api().store.setAuthor(authorFile(name, next.authorId));
      set({ askName: null });
      get().notify('Brought across your name and look from Video Notes. Notes you add are signed ' + name + '.');
    },

    setImportOpen(open) {
      set({ importOpen: open });
    },

    setPrefsOpen(open) {
      set({ prefsOpen: open });
    },

    setAskName(mode) {
      set({ askName: mode });
    },

    async refreshVaults() {
      set({ vaults: await api().vaults.list() });
    },

    async addVault() {
      const r = await api().vaults.add();
      if (!r) return;
      set({ vaults: r.list });
      get().notify(r.added ? 'Added the vault “' + r.vault.name + '”.' : '“' + r.vault.name + '” is already on the list.');
    },

    async renameVault(id, name) {
      set({ vaults: await api().vaults.rename(id, name) });
    },

    async forgetVault(id) {
      const r = await api().vaults.remove(id);
      set({ vaults: r.list });
      if (r.ok && get().prefs.vaultView === id) await savePrefs({ ...get().prefs, vaultView: '' });
    },

    async makeDefault(id) {
      set({ vaults: await api().vaults.setDefault(id) });
    },

    async viewVault(id) {
      await savePrefs({ ...get().prefs, vaultView: id });
      const v = get().vaults.find((x) => x.id === id);
      if (!v) return;
      /* Looking at one vault makes it where new sessions go, as in Video Notes - unless
         it is read-only for you, when they keep going to the default. */
      if (!v.writable) {
        const def = get().vaults.find((x) => x.isDefault);
        get().notify('“' + v.name + '” is read-only for you, so new sessions still go into “' + (def?.name ?? 'the default vault') + '”.');
      } else if (!v.isDefault) {
        await get().makeDefault(id);
      }
    },

    notify(text, action) {
      const id = ++noticeId;
      set({ notices: [...get().notices, { id, text, action }] });
      setTimeout(() => get().dismiss(id), action ? 15000 : 8000);
    },

    dismiss(id) {
      set({ notices: get().notices.filter((n) => n.id !== id) });
    }
  };
});
