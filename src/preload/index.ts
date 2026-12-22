import { contextBridge, ipcRenderer } from 'electron';
import { Channels, type MatNotesApi } from '@shared/api';

/*
 * The window's only way into the main process. Everything here is listed in
 * src/shared/api.ts; the window sees `window.matNotes` and nothing else of Electron.
 */
const api: MatNotesApi = {
  appInfo: () => ipcRenderer.invoke(Channels.appInfo)
};

contextBridge.exposeInMainWorld('matNotes', api);
