/*
 * The one list of what the window may ask the main process for.
 *
 * The preload script exposes exactly this object as `window.matNotes`, and the main
 * process registers one handler per channel below. Both sides import this file, so a
 * renamed call or a changed shape is a type error on both ends rather than a silent
 * `undefined` at run time.
 */

export interface AppInfo {
  name: string;
  version: string;
  /** true in an installed or portable build, false when run from source */
  packaged: boolean;
}

/** A vault as the window sees it: where it is and what can be done with it right now. */
export interface VaultInfo {
  id: string;
  name: string;
  path: string;
  /** the folder is there (a Drive folder may not have synced, a drive may be unplugged) */
  available: boolean;
  /** this coach can save into it (a folder shared as Viewer reads but never writes) */
  writable: boolean;
  /** where a new session goes */
  isDefault: boolean;
  /** how many sessions its library lists */
  sessions: number;
}

/** A video file the user chose, ready to play from the local server. */
export interface VideoFile {
  path: string;
  name: string;
  size: number;
  /** http://127.0.0.1:<port>/media?p=... ; seeking works, since it streams by range */
  url: string;
}

export interface MoveResult {
  ok: boolean;
  /** the session's key in its new vault */
  key?: string;
  /** why not: 'same', 'unavailable', 'exists', 'duplicates', 'missing', or a message */
  reason?: string;
}

export interface UpdateInfo {
  latest: string;
  url: string;
}

/*
 * Storage is a key/value store of strings, the same contract Video Notes' window had:
 * the main process decides which vault and which file a key lives in, and the window
 * never sees a path. Keys look like `vault:v2|vnotes:<session>`; see vaultstore.ts.
 */
export interface StoreApi {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<boolean>;
  keys(): Promise<string[]>;
  /** removes a session's notes for good; the window confirms first, this does not */
  delete(key: string): Promise<boolean>;
  /** who is writing: every save goes into this coach's own files */
  setAuthor(author: string): Promise<boolean>;
}

export interface VaultsApi {
  list(): Promise<VaultInfo[]>;
  /** asks for a folder; null if the user cancelled */
  add(): Promise<{ vault: { id: string; name: string; path: string }; added: boolean; list: VaultInfo[] } | null>;
  rename(id: string, name: string): Promise<VaultInfo[]>;
  /** forgets the vault; its folder is left exactly where it is */
  remove(id: string): Promise<{ ok: boolean; list: VaultInfo[] }>;
  setDefault(id: string): Promise<VaultInfo[]>;
  /** opens the vault's folder in Explorer */
  reveal(id: string): Promise<boolean>;
  /** what a whole-vault backup would hold, before anything is written */
  backupPlan(id: string): Promise<BackupPlan | null>;
  /**
   * Zips the whole vault into one dated file, in a folder the user chooses. Videos are
   * left out unless asked for. null if the user cancelled the folder choice.
   */
  backup(id: string, includeVideos: boolean): Promise<BackupResult | null>;
}

export interface BackupPlan {
  name: string;
  files: number;
  bytes: number;
  /** video files in the vault (exported clips, mostly), offered separately */
  videos: number;
  videoBytes: number;
}

export interface BackupResult {
  ok: boolean;
  path?: string;
  files?: number;
  bytes?: number;
  reason?: string;
}

/** Import from Video Notes. */
export interface ImportCounts {
  sessions: number;
  notes: number;
  comments: number;
  drawings: number;
  summaries: number;
  clips: number;
}

export interface ImportCheckResult {
  ok: boolean;
  reason?: string;
  source?: ImportCounts;
  target?: ImportCounts;
  fresh?: number;
  existing?: number;
}

export interface ImportRunResult extends ImportCheckResult {
  after?: ImportCounts;
  copied?: number;
  besides?: number;
  stillDeleted?: number;
  done?: number;
  problem?: string;
}

export interface VideoNotesPrefs {
  userName: string;
  authorId: string;
  legacyAuthor: string;
  theme: string;
}

export interface ImportApi {
  /** Video Notes' vaults and settings on this computer, if it has any */
  sources(): Promise<{ vaults: { name: string; path: string; available: boolean }[]; prefs: VideoNotesPrefs | null }>;
  /** asks for a Video Notes vault folder; null if cancelled */
  pick(): Promise<string | null>;
  /** counts both sides; nothing is copied */
  check(source: string, vaultId: string): Promise<ImportCheckResult>;
  /** copies the sessions in, checking each one */
  run(source: string, vaultId: string): Promise<ImportRunResult>;
}

/** Saving a file the user names, and reading one they pick. */
export interface FilesApi {
  /** asks where to save text; returns the path written, or null if cancelled */
  saveText(defaultName: string, text: string, kind: 'json' | 'md'): Promise<string | null>;
  /** saves a data: URL image (a note's drawing) */
  saveImage(defaultName: string, dataUrl: string): Promise<string | null>;
  /** asks for a file and reads it as text; null if cancelled */
  openText(kind: 'json'): Promise<{ name: string; text: string } | null>;
}

/** Folders are real directories in a vault's Sessions folder, as 'a/b' paths. */
export interface FoldersApi {
  list(vaultId: string): Promise<string[]>;
  /** each folder, with whether this coach can write into it */
  access(vaultId: string): Promise<Record<string, boolean>>;
  create(vaultId: string, rel: string): Promise<boolean>;
  rename(vaultId: string, from: string, to: string): Promise<boolean>;
  /** only an empty folder: removing a folder never deletes notes */
  remove(vaultId: string, rel: string): Promise<boolean>;
}

export interface SessionsApi {
  /** into a folder of the same vault ('' for the top) */
  move(key: string, groupPath: string): Promise<boolean>;
  /** into another vault, copied and checked before the original goes */
  toVault(key: string, vaultId: string, groupPath: string): Promise<MoveResult>;
  writable(key: string): Promise<boolean>;
  /**
   * Deletes this coach's notes for a session by sending them to the Recycle Bin; in a
   * shared vault the other coaches' files stay. Nothing goes if anything cannot.
   */
  trash(key: string): Promise<{ ok: boolean; reason?: string }>;
}

export interface VideoApi {
  /** asks for a video file; null if the user cancelled */
  open(): Promise<VideoFile | null>;
  /** a file the window already knows of, e.g. from a saved session; null if it has gone */
  stat(path: string): Promise<VideoFile | null>;
}

/** A map or page in a vault's Systems folder, by its path inside that folder. */
export interface SystemsFile {
  path: string;
  title: string;
  /** when the file last changed, in ms */
  modified: number;
}

export interface SystemsListing {
  /** false until the first map or page is made */
  exists: boolean;
  writable: boolean;
  maps: SystemsFile[];
  pages: SystemsFile[];
  /** every folder, empty ones too, as paths with forward slashes */
  folders: string[];
  /** everything else: pictures, clips, PDFs… (title is the file name) */
  files: SystemsFile[];
}

/** a change to a file or folder in the Systems folder: done, or why not */
export type FileChange = { ok: true; path: string } | { ok: false; reason: string };

/** something put in the vault's bin, and how to bring it back */
export type Binned = { ok: true; from: string; binned: string } | { ok: false; reason: string };

export interface MapRead {
  path: string;
  title: string;
  canvas: import('./canvas').Canvas;
  /** parts of the file that couldn't be drawn and were left out */
  problems: string[];
  /** names this text; a save says which version it replaces */
  version: string;
}

export type SaveResult = { ok: true; version: string } | { ok: false; reason: 'changed' | 'gone' | 'locked' | string };

export interface LockHolder {
  who: string;
  since: number;
  refreshed: number;
}
export type LockAnswer = { ok: true } | { ok: false; holder: LockHolder } | { ok: false; reason: string };

/** Maps (.canvas) and pages (.md) in a vault's Systems folder, which is an Obsidian vault. */
export interface SystemsApi {
  list(vaultId: string): Promise<SystemsListing | null>;
  readMap(vaultId: string, path: string): Promise<MapRead | { error: string }>;
  /** saves over the version read; refuses if the file changed meanwhile */
  writeMap(vaultId: string, path: string, canvasText: string, baseVersion: string): Promise<SaveResult>;
  /** a new empty map; never replaces one */
  createMap(vaultId: string, name: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }>;
  /** the page with this title, made empty if the vault has none (in `folder` if given, else Pages) */
  ensurePage(vaultId: string, title: string, folder?: string): Promise<{ ok: true; path: string; created: boolean } | { ok: false; reason: string }>;
  /** a new empty folder; never replaces anything */
  createFolder(vaultId: string, parent: string, name: string): Promise<FileChange>;
  /** a new name for a file or folder, in the same place; refused if the name is taken */
  renamePath(vaultId: string, path: string, name: string): Promise<FileChange>;
  /** moves a file or folder into another folder ('' is the top); refused if the name is taken there */
  movePath(vaultId: string, path: string, toFolder: string): Promise<FileChange>;
  /** into the vault's .trash folder (Obsidian's bin), never deleted */
  binPath(vaultId: string, path: string): Promise<Binned>;
  /** back out of the bin to where it was, if that place is still free */
  unbinPath(vaultId: string, binned: string, to: string): Promise<FileChange>;
  /** opens the file in Obsidian; false if Obsidian is not installed */
  openInObsidian(vaultId: string, path: string): Promise<boolean>;
  /** shows a file in Explorer */
  revealPath(vaultId: string, path: string): Promise<boolean>;
  /** a picture or clip in the folder, ready to show */
  fileUrl(vaultId: string, path: string): Promise<string | null>;
  readPage(vaultId: string, path: string): Promise<{ path: string; title: string; text: string; version: string } | { error: string }>;
  /** opens the Systems folder in Explorer */
  reveal(vaultId: string): Promise<boolean>;
  /** takes or refreshes the edit lock on a map or page; `force` takes it over */
  /** `who` is the name other coaches see while it's held */
  lock(vaultId: string, path: string, force: boolean, who: string): Promise<LockAnswer>;
  unlock(vaultId: string, path: string): Promise<boolean>;
  /** saves a page over the version it was read as */
  writePage(vaultId: string, path: string, text: string, baseVersion: string): Promise<SaveResult>;
  /** what each ![[embed]] in a page is: a file to show, a page's text, or not found */
  embeds(vaultId: string, names: string[]): Promise<Record<string, EmbedInfo>>;
  /** the file a [[link]] names, if there is one: a page, or another file */
  resolve(vaultId: string, name: string): Promise<string | null>;
  backlinks(vaultId: string, path: string): Promise<{ pages: SystemsFile[]; maps: SystemsFile[] }>;
  /** asks for a picture or clip and copies it into Attachments; gives the name to embed */
  addAttachment(vaultId: string): Promise<{ name: string } | { error: string } | null>;
  /** every page and map and how they link */
  graph(vaultId: string): Promise<GraphData>;
  /** a student's own copy of a map, into a vault they can write to */
  copyMap(fromVault: string, path: string, toVault: string): Promise<{ path: string; pagesCopied: number; pagesKept: number; pictures: number } | { error: string }>;
  /** the map and its pages as one HTML file for a phone; asks where to save it */
  exportPhone(vaultId: string, path: string): Promise<{ file: string; pages: number; pictures: number; leftOut: string[] } | { error: string } | null>;
  /** the old Recap Tool's data folder, if it is where that app keeps it */
  recapToolDir(): Promise<string | null>;
  /** asks for a Recap Tool folder; null if cancelled */
  pickRecapFolder(): Promise<string | null>;
  listRecaps(dir: string): Promise<RecapFound[]>;
  /** makes a map from each recap folder; the Recap Tool's files are only read */
  importRecaps(vaultId: string, folders: string[]): Promise<RecapImportResult[] | { error: string }>;
}

export interface GraphData {
  nodes: { id: string; title: string; kind: 'page' | 'map' | 'missing' }[];
  links: { from: string; to: string }[];
}

export interface EmbedInfo {
  kind: 'image' | 'video' | 'audio' | 'pdf' | 'page' | 'other' | 'missing';
  /** the file inside Systems */
  path?: string;
  /** where the window can load it from */
  url?: string;
  /** for a page: its text */
  text?: string;
}

export interface RecapFound {
  folder: string;
  title: string;
  nodes: number;
  connectors: number;
  modified: string;
  problem?: string;
}

export interface RecapImportResult {
  folder: string;
  title: string;
  outcome: 'made' | 'already' | 'failed';
  map?: string;
  pagesMade: number;
  pagesUsed: number;
  pictures: number;
  reason?: string;
}

/** The Video editor: downloading from YouTube and cutting clips, with the bundled tools. */
export interface ToolStatus {
  ytdlp: { path: string; version: string; updated: boolean } | null;
  ffmpeg: { path: string; version: string } | null;
  ready: boolean;
}

export interface VideoError {
  code: string;
  message: string;
  /** the last lines the program printed, for the error log */
  detail?: string;
}

export interface ProbeInfo {
  id: string;
  title: string;
  channel: string;
  duration: number;
  liveStatus: string;
  heights: number[];
  /** the likely download size at 1080, 720 and 480 */
  bytes: Record<number, number>;
}

export interface EditorProgress {
  kind: 'download' | 'cut';
  /** the video id of a download, the clip id of a cut */
  id: string;
  phase: string;
  percent?: number | null;
  speed?: number | null;
  eta?: number | null;
}

export interface CutRequest {
  /** the clip's id, which progress reports carry */
  id: string;
  vaultId: string;
  /** the session's name, for the vault's Clips/<session> folder */
  sessionName: string;
  /** a video file the window already opened (only those may be cut) */
  src: string;
  /** seconds in that file */
  start: number;
  end: number;
  name: string;
  rotation: number;
  edit: import('./clipEdit').ClipEdit | null;
  place: import('./clips').ClipPlace;
  /** for place 'folder' */
  folder?: string;
}

export type CutAnswer =
  | { ok: true; path: string; bytes: number; /** for place 'systems': what to put in a page */ embed?: string }
  | { ok: false; error: VideoError };

/** a video found in the downloads folder or among saved clips, ready to play */
export interface ListedVideo extends VideoFile {
  /** last changed, ms since 1970 */
  modified: number;
  /** where it is, in words: "Downloads", or the vault and session a clip was cut from */
  group: string;
}

/** the error logs on this computer (see main/log.ts) */
export interface LogApi {
  /** something done, kept in memory: only the last 10 reach the log, and only with an error */
  event(what: string): void;
  error(message: string, detail?: string): void;
  /** the report as it would be sent: shown before it leaves */
  report(): Promise<string>;
  /** saves the report as a text file where the person chooses */
  save(): Promise<string | null>;
  /** opens the logs folder */
  folder(): Promise<boolean>;
}

export interface EditorApi {
  status(): Promise<ToolStatus>;
  /** fetches a newer yt-dlp; only ever when the person clicks for it */
  updateDownloader(): Promise<{ ok: boolean; message: string; status: ToolStatus }>;
  probe(link: string): Promise<{ ok: true; info: ProbeInfo } | { ok: false; info?: ProbeInfo; error: VideoError }>;
  /** downloads into `dir` ('' for the default folder); the file comes back ready to play */
  download(link: string, height: number, dir: string, expectedBytes: number): Promise<{ ok: true; video: VideoFile } | { ok: false; error: VideoError }>;
  cancelDownload(): Promise<boolean>;
  /** where downloads go when no folder is chosen */
  defaultDownloadDir(): Promise<string>;
  /** asks for a folder; null if cancelled */
  pickFolder(title: string): Promise<string | null>;
  cut(req: CutRequest): Promise<CutAnswer>;
  cancelCut(): Promise<boolean>;
  /** shows a file this run saved or listed, in Explorer */
  reveal(file: string): Promise<boolean>;
  /** the videos in the downloads folder, and the clips saved into the vaults and the clip folder */
  listVideos(): Promise<{ downloads: ListedVideo[]; clips: ListedVideo[] }>;
  /** a new name for a listed video, in the same folder; refused if the name is taken */
  renameVideo(path: string, name: string): Promise<{ ok: true; video: VideoFile } | { ok: false; reason: string }>;
  /** into the Windows Recycle Bin, where it can be restored from */
  binVideo(path: string): Promise<{ ok: boolean; reason?: string }>;
  /** download and cut progress; returns the way to stop listening */
  onProgress(fn: (p: EditorProgress) => void): () => void;
}

export interface MatNotesApi {
  appInfo(): Promise<AppInfo>;
  /** the newest release on GitHub, or null if it could not be checked */
  checkUpdate(): Promise<UpdateInfo | null>;
  /** opens an http(s) link in the user's browser */
  openExternal(url: string): Promise<boolean>;
  log: LogApi;
  store: StoreApi;
  vaults: VaultsApi;
  folders: FoldersApi;
  sessions: SessionsApi;
  video: VideoApi;
  files: FilesApi;
  importer: ImportApi;
  systems: SystemsApi;
  editor: EditorApi;
}

/** IPC channel names, kept in one place so main and preload cannot drift apart. */
export const Channels = {
  appInfo: 'app:info',
  logEvent: 'log:event',
  logError: 'log:error',
  logReport: 'log:report',
  logSave: 'log:save',
  logFolder: 'log:folder',
  checkUpdate: 'app:checkUpdate',
  openExternal: 'app:openExternal',

  storeGet: 'store:get',
  storeSet: 'store:set',
  storeKeys: 'store:keys',
  storeDelete: 'store:delete',
  storeAuthor: 'store:author',

  vaultList: 'vault:list',
  vaultAdd: 'vault:add',
  vaultRename: 'vault:rename',
  vaultRemove: 'vault:remove',
  vaultDefault: 'vault:default',
  vaultReveal: 'vault:reveal',

  folderList: 'folder:list',
  folderAccess: 'folder:access',
  folderCreate: 'folder:create',
  folderRename: 'folder:rename',
  folderRemove: 'folder:remove',

  sessionMove: 'session:move',
  sessionToVault: 'session:toVault',
  sessionWritable: 'session:writable',
  sessionTrash: 'session:trash',

  videoOpen: 'video:open',
  videoStat: 'video:stat',
  vaultBackupPlan: 'vault:backupPlan',
  vaultBackup: 'vault:backup',
  fileSaveText: 'file:saveText',
  fileSaveImage: 'file:saveImage',
  fileOpenText: 'file:openText',
  importSources: 'import:sources',
  importPick: 'import:pick',
  importCheck: 'import:check',
  importRun: 'import:run',

  systemsList: 'systems:list',
  systemsReadMap: 'systems:readMap',
  systemsWriteMap: 'systems:writeMap',
  systemsCreateMap: 'systems:createMap',
  systemsEnsurePage: 'systems:ensurePage',
  systemsReadPage: 'systems:readPage',
  systemsReveal: 'systems:reveal',
  systemsCreateFolder: 'systems:createFolder',
  systemsRenamePath: 'systems:renamePath',
  systemsMovePath: 'systems:movePath',
  systemsBinPath: 'systems:binPath',
  systemsUnbinPath: 'systems:unbinPath',
  systemsOpenInObsidian: 'systems:openInObsidian',
  systemsRevealPath: 'systems:revealPath',
  systemsFileUrl: 'systems:fileUrl',
  systemsLock: 'systems:lock',
  systemsUnlock: 'systems:unlock',
  systemsWritePage: 'systems:writePage',
  systemsEmbeds: 'systems:embeds',
  systemsResolve: 'systems:resolve',
  systemsBacklinks: 'systems:backlinks',
  systemsAddAttachment: 'systems:addAttachment',
  systemsGraph: 'systems:graph',
  systemsCopyMap: 'systems:copyMap',
  systemsExportPhone: 'systems:exportPhone',
  recapDir: 'recap:dir',
  recapPick: 'recap:pick',
  recapList: 'recap:list',
  recapImport: 'recap:import',

  editorStatus: 'editor:status',
  editorUpdate: 'editor:update',
  editorProbe: 'editor:probe',
  editorDownload: 'editor:download',
  editorCancelDownload: 'editor:cancelDownload',
  editorDefaultDir: 'editor:defaultDir',
  editorPickFolder: 'editor:pickFolder',
  editorCut: 'editor:cut',
  editorCancelCut: 'editor:cancelCut',
  editorReveal: 'editor:reveal',
  editorList: 'editor:list',
  editorRename: 'editor:rename',
  editorBin: 'editor:bin',
  /** main to window */
  editorProgress: 'editor:progress'
} as const;

/** The folder inside a vault that holds sessions; Systems/ (phase 2) sits beside it. */
export const SESSIONS_DIR = 'Sessions';

/** Where releases are published, for the update check. */
export const RELEASES_API = 'https://api.github.com/repos/Carel-Haasbroek/Mat-Notes/releases/latest';

/*
 * Reads GitHub's "latest release" answer. Pure, so it is tested without the network:
 * anything that is not a usable release is null, never an error.
 */
export function parseRelease(body: string): UpdateInfo | null {
  try {
    const rel = JSON.parse(body) as { tag_name?: unknown; html_url?: unknown };
    if (typeof rel.tag_name !== 'string' || typeof rel.html_url !== 'string') return null;
    if (!/^https:\/\/github\.com\//.test(rel.html_url)) return null;
    return { latest: rel.tag_name.replace(/^v/, ''), url: rel.html_url };
  } catch {
    return null;
  }
}

/** true when `latest` is a newer version than `current` (both "1.2.3"). */
export function isNewer(latest: string, current: string): boolean {
  const a = latest.split('.').map((n) => parseInt(n, 10) || 0);
  const b = current.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}
