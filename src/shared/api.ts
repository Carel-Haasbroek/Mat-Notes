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

export interface MatNotesApi {
  appInfo(): Promise<AppInfo>;
}

/** IPC channel names, kept in one place so main and preload cannot drift apart. */
export const Channels = {
  appInfo: 'app:info'
} as const;
