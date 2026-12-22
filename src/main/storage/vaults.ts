/*
 * The vaults: named root folders holding notes, all live at once.
 *
 * A vault is somewhere notes live - this machine, or a folder inside Google Drive or
 * Dropbox that a squad shares. They are not modes you switch between: every vault is
 * read and written, and `default` only decides where a *new* session goes.
 *
 * The list lives in userData rather than in any vault, because it cannot live inside
 * the thing it points at, and because it is per-machine: each coach registers the
 * shared folder on their own laptop, under whatever name and drive letter it has there.
 *
 *   { "default": "v1",
 *     "vaults": [ { "id": "v1", "name": "My notes",   "path": "...\\mat-notes\\Notes" },
 *                 { "id": "v2", "name": "Squad 2026", "path": "G:\\My Drive\\Match notes" } ] }
 *
 * Ported from Video Notes' electron/vaults.js; behaviour unchanged.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

/** One vault as saved in vaults.json. */
export interface VaultRecord {
  id: string;
  name: string;
  path: string;
}

/** One vault as reported to the window: the record plus what is true of it right now. */
export interface VaultInfo extends VaultRecord {
  available: boolean;
  writable: boolean;
  isDefault: boolean;
}

interface SavedVaults {
  default?: string;
  vaults?: unknown;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeAtomic(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/* A path that exists but cannot be written to - a Drive/Dropbox folder shared as
   Viewer refuses every write, and only a directory check means anything, since a
   write is always "new file, then rename" into somewhere that may not exist yet.
   fs.accessSync(dir, W_OK) is not trustworthy here: on Windows it does not evaluate
   an NTFS deny-ACE on a directory the way the real write APIs do, so it reports a
   locked Drive/Dropbox folder as writable. A real probe write is the only check that
   agrees with what actually happens when this app tries to save. */
/* App tests can mark folders read-only, as a student's view of a team vault on Drive
   is; a packaged app clears this at start (see index.ts) */
function markedReadOnly(dir: string): boolean {
  const list = process.env.MAT_NOTES_TEST_READONLY;
  if (!list) return false;
  const d = path.resolve(dir).toLowerCase();
  return list
    .split(path.delimiter)
    .filter(Boolean)
    .some((r) => {
      const root = path.resolve(r).toLowerCase();
      return d === root || d.startsWith(root + path.sep);
    });
}

export function writableDir(dir: string): boolean {
  if (markedReadOnly(dir)) return false;
  const probe = path.join(dir, '.vn-write-check.' + process.pid + '.tmp');
  try {
    fs.writeFileSync(probe, '');
  } catch {
    return false;
  }
  try {
    fs.unlinkSync(probe);
  } catch {
    /* the probe is harmless if it lingers */
  }
  return true;
}

function isRecord(v: unknown): v is VaultRecord {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as VaultRecord).id === 'string' &&
    (v as VaultRecord).id !== '' &&
    typeof (v as VaultRecord).path === 'string' &&
    (v as VaultRecord).path !== ''
  );
}

export class Vaults {
  readonly file: string;
  vaults: VaultRecord[];
  defaultId: string;

  /*
   * `firstDir` is where the first vault goes on a first run. Nothing is moved and
   * nothing is asked; the folder is created when something is first written to it.
   */
  constructor(userDataDir: string, firstDir: string) {
    this.file = path.join(userDataDir, 'vaults.json');
    const saved = readJson(this.file) as SavedVaults | null;
    if (saved && Array.isArray(saved.vaults) && saved.vaults.length) {
      this.vaults = saved.vaults.filter(isRecord);
      this.defaultId = typeof saved.default === 'string' ? saved.default : '';
    } else {
      this.vaults = [{ id: 'v1', name: 'My notes', path: firstDir }];
      this.defaultId = 'v1';
      this.save();
    }
    /* A file whose every entry was unusable still leaves somewhere to write. */
    if (!this.vaults.length) {
      this.vaults = [{ id: 'v1', name: 'My notes', path: firstDir }];
      this.defaultId = 'v1';
      this.save();
    }
    if (!this.byId(this.defaultId)) this.defaultId = this.vaults[0]!.id;
  }

  private save(): void {
    writeAtomic(this.file, JSON.stringify({ default: this.defaultId, vaults: this.vaults }, null, 2));
  }

  /* An id is never reused, so a key naming a removed vault can never quietly start
     pointing at a different one. */
  private nextId(): string {
    let n = 1;
    for (const v of this.vaults) {
      const m = /^v(\d+)$/.exec(v.id);
      if (m && +m[1]! >= n) n = +m[1]! + 1;
    }
    return 'v' + n;
  }

  byId(id: string | null | undefined): VaultRecord | null {
    return this.vaults.find((v) => v.id === id) ?? null;
  }

  /* The vault that unprefixed keys belong to - everything written before vaults. */
  first(): VaultRecord | null {
    return this.vaults[0] ?? null;
  }

  /* A path that is not there yet is not an error: a Drive folder may not have synced,
     and an external drive may be unplugged. Say so rather than inventing an empty one. */
  available(v: VaultRecord): boolean {
    try {
      return fs.statSync(v.path).isDirectory();
    } catch {
      return false;
    }
  }

  /* Separate from available(): a folder that exists can still refuse every write. */
  writable(v: VaultRecord): boolean {
    return writableDir(v.path);
  }

  list(): VaultInfo[] {
    return this.vaults.map((v) => {
      const ok = this.available(v);
      return {
        id: v.id,
        name: v.name || path.basename(v.path),
        path: v.path,
        available: ok,
        writable: ok && this.writable(v),
        isDefault: v.id === this.defaultId
      };
    });
  }

  add(dir: string, name?: string): { vault: VaultRecord; added: boolean } {
    const resolved = path.resolve(dir);
    const already = this.vaults.find((v) => path.resolve(v.path) === resolved);
    if (already) return { vault: already, added: false };
    const v: VaultRecord = {
      id: this.nextId(),
      name: (name || path.basename(resolved) || 'Vault').slice(0, 60),
      path: resolved
    };
    this.vaults.push(v);
    this.save();
    return { vault: v, added: true };
  }

  rename(id: string, name: string): boolean {
    const v = this.byId(id);
    if (!v) return false;
    v.name = String(name || '').trim().slice(0, 60) || path.basename(v.path);
    this.save();
    return true;
  }

  /* Removing forgets the vault. It never touches the folder: that is somebody's work,
     and a list entry is not the notes. */
  remove(id: string): boolean {
    if (this.vaults.length <= 1) return false; /* always keep somewhere to write */
    const before = this.vaults.length;
    this.vaults = this.vaults.filter((v) => v.id !== id);
    if (this.vaults.length === before) return false;
    if (this.defaultId === id) this.defaultId = this.vaults[0]!.id;
    this.save();
    return true;
  }

  setDefault(id: string): boolean {
    if (!this.byId(id)) return false;
    this.defaultId = id;
    this.save();
    return true;
  }
}
