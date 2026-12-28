import { contextBridge, ipcRenderer } from 'electron';
import { Channels as C, type EditorProgress, type MatNotesApi } from '@shared/api';

/*
 * The window's only way into the main process. Everything here is listed in
 * src/shared/api.ts; the window sees `window.matNotes` and nothing else of Electron.
 */
const call = ipcRenderer.invoke.bind(ipcRenderer);

const api: MatNotesApi = {
  appInfo: () => call(C.appInfo),
  checkUpdate: () => call(C.checkUpdate),
  openExternal: (url) => call(C.openExternal, url),
  log: {
    event: (what) => ipcRenderer.send(C.logEvent, what),
    error: (message, detail) => ipcRenderer.send(C.logError, message, detail ?? ''),
    report: () => call(C.logReport),
    save: () => call(C.logSave),
    folder: () => call(C.logFolder)
  },
  store: {
    get: (key) => call(C.storeGet, key),
    set: (key, value) => call(C.storeSet, key, value),
    keys: () => call(C.storeKeys),
    delete: (key) => call(C.storeDelete, key),
    setAuthor: (author) => call(C.storeAuthor, author)
  },
  vaults: {
    list: () => call(C.vaultList),
    add: () => call(C.vaultAdd),
    rename: (id, name) => call(C.vaultRename, id, name),
    remove: (id) => call(C.vaultRemove, id),
    setDefault: (id) => call(C.vaultDefault, id),
    reveal: (id) => call(C.vaultReveal, id),
    backupPlan: (id) => call(C.vaultBackupPlan, id),
    backup: (id, includeVideos) => call(C.vaultBackup, id, includeVideos)
  },
  folders: {
    list: (vaultId) => call(C.folderList, vaultId),
    access: (vaultId) => call(C.folderAccess, vaultId),
    create: (vaultId, rel) => call(C.folderCreate, vaultId, rel),
    rename: (vaultId, from, to) => call(C.folderRename, vaultId, from, to),
    remove: (vaultId, rel) => call(C.folderRemove, vaultId, rel)
  },
  sessions: {
    move: (key, groupPath) => call(C.sessionMove, key, groupPath),
    toVault: (key, vaultId, groupPath) => call(C.sessionToVault, key, vaultId, groupPath),
    writable: (key) => call(C.sessionWritable, key),
    trash: (key) => call(C.sessionTrash, key)
  },
  video: {
    open: () => call(C.videoOpen),
    stat: (path) => call(C.videoStat, path)
  },
  files: {
    saveText: (name, text, kind) => call(C.fileSaveText, name, text, kind),
    saveImage: (name, dataUrl) => call(C.fileSaveImage, name, dataUrl),
    openText: (kind) => call(C.fileOpenText, kind)
  },
  importer: {
    sources: () => call(C.importSources),
    pick: () => call(C.importPick),
    check: (source, vaultId) => call(C.importCheck, source, vaultId),
    run: (source, vaultId) => call(C.importRun, source, vaultId)
  },
  systems: {
    list: (vaultId) => call(C.systemsList, vaultId),
    readMap: (vaultId, path) => call(C.systemsReadMap, vaultId, path),
    writeMap: (vaultId, path, text, base) => call(C.systemsWriteMap, vaultId, path, text, base),
    createMap: (vaultId, name) => call(C.systemsCreateMap, vaultId, name),
    ensurePage: (vaultId, title, folder) => call(C.systemsEnsurePage, vaultId, title, folder ?? ''),
    createFolder: (vaultId, parent, name) => call(C.systemsCreateFolder, vaultId, parent, name),
    renamePath: (vaultId, path, name) => call(C.systemsRenamePath, vaultId, path, name),
    movePath: (vaultId, path, to) => call(C.systemsMovePath, vaultId, path, to),
    binPath: (vaultId, path) => call(C.systemsBinPath, vaultId, path),
    unbinPath: (vaultId, binned, to) => call(C.systemsUnbinPath, vaultId, binned, to),
    openInObsidian: (vaultId, path) => call(C.systemsOpenInObsidian, vaultId, path),
    revealPath: (vaultId, path) => call(C.systemsRevealPath, vaultId, path),
    fileUrl: (vaultId, path) => call(C.systemsFileUrl, vaultId, path),
    readPage: (vaultId, path) => call(C.systemsReadPage, vaultId, path),
    reveal: (vaultId) => call(C.systemsReveal, vaultId),
    lock: (vaultId, path, force, who) => call(C.systemsLock, vaultId, path, force, who),
    unlock: (vaultId, path) => call(C.systemsUnlock, vaultId, path),
    writePage: (vaultId, path, text, base) => call(C.systemsWritePage, vaultId, path, text, base),
    embeds: (vaultId, names) => call(C.systemsEmbeds, vaultId, names),
    resolve: (vaultId, name) => call(C.systemsResolve, vaultId, name),
    backlinks: (vaultId, path) => call(C.systemsBacklinks, vaultId, path),
    addAttachment: (vaultId) => call(C.systemsAddAttachment, vaultId),
    graph: (vaultId) => call(C.systemsGraph, vaultId),
    copyMap: (fromVault, path, toVault) => call(C.systemsCopyMap, fromVault, path, toVault),
    exportPhone: (vaultId, path) => call(C.systemsExportPhone, vaultId, path),
    recapToolDir: () => call(C.recapDir),
    pickRecapFolder: () => call(C.recapPick),
    listRecaps: (dir) => call(C.recapList, dir),
    importRecaps: (vaultId, folders) => call(C.recapImport, vaultId, folders)
  },
  editor: {
    status: () => call(C.editorStatus),
    updateDownloader: () => call(C.editorUpdate),
    probe: (link) => call(C.editorProbe, link),
    download: (link, height, dir, expectedBytes) => call(C.editorDownload, link, height, dir, expectedBytes),
    cancelDownload: () => call(C.editorCancelDownload),
    defaultDownloadDir: () => call(C.editorDefaultDir),
    pickFolder: (title) => call(C.editorPickFolder, title),
    cut: (req) => call(C.editorCut, req),
    cancelCut: () => call(C.editorCancelCut),
    reveal: (file) => call(C.editorReveal, file),
    listVideos: () => call(C.editorList),
    renameVideo: (file, name) => call(C.editorRename, file, name),
    binVideo: (file) => call(C.editorBin, file),
    onProgress: (fn) => {
      const listener = (_e: Electron.IpcRendererEvent, p: EditorProgress) => fn(p);
      ipcRenderer.on(C.editorProgress, listener);
      return () => ipcRenderer.removeListener(C.editorProgress, listener);
    }
  }
};

contextBridge.exposeInMainWorld('matNotes', api);
