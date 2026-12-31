import { create } from 'zustand';
import type { SystemsListing, VaultInfo } from '@shared/api';
import { useApp } from './app';

/*
 * The Recap tool's view of each vault's Systems folder: its maps and pages, as files.
 * Read again whenever the Recap tool asks, since Obsidian, Drive or another coach may
 * have changed the folder since.
 */

export interface VaultSystems {
  vault: VaultInfo;
  listing: SystemsListing | null;
}

interface SystemsState {
  byVault: Record<string, SystemsListing | null>;
  loading: boolean;
  /** the map in the Map editor */
  open: { vault: string; path: string } | null;
  /** the page picked in Pages */
  page: { vault: string; path: string } | null;
  /** the map in Study */
  study: { vault: string; path: string } | null;
  openMap(vault: string, path: string): void;
  openStudy(vault: string, path: string): void;
  /** Study for a vault this coach can't write to (a student's view of the team vault), else the editor */
  openBest(vault: string, path: string): void;
  openPage(vault: string, path: string): void;
  refresh(): Promise<void>;
  /** makes a map in the vault; returns its path, or null after saying why not */
  createMap(vaultId: string, name: string): Promise<string | null>;
}

export const useSystems = create<SystemsState>((set, get) => ({
  byVault: {},
  loading: false,
  open: null,
  page: null,
  study: null,

  openStudy(vault, path) {
    set({ study: { vault, path } });
    useApp.getState().showSubTab('recap', 'study');
  },

  openBest(vault, path) {
    if (get().byVault[vault]?.writable) get().openMap(vault, path);
    else get().openStudy(vault, path);
  },

  openMap(vault, path) {
    set({ open: { vault, path } });
    useApp.getState().showSubTab('recap', 'editor');
  },

  openPage(vault, path) {
    set({ page: { vault, path } });
    useApp.getState().showSubTab('recap', 'pages');
  },

  async refresh() {
    set({ loading: true });
    const vaults = useApp.getState().vaults.filter((v) => v.available);
    const pairs = await Promise.all(vaults.map(async (v) => [v.id, await window.matNotes.systems.list(v.id)] as const));
    set({ byVault: Object.fromEntries(pairs), loading: false });
  },

  async createMap(vaultId, name) {
    const r = await window.matNotes.systems.createMap(vaultId, name);
    if (!r.ok) {
      useApp.getState().notify(r.reason);
      return null;
    }
    await get().refresh();
    return r.path;
  }
}));

/**
 * The vaults the Recap tool shows: the one the vault picker looks at, or every vault
 * that is there when it looks at all of them.
 */
export function shownVaults(vaults: VaultInfo[], view: string): VaultInfo[] {
  const there = vaults.filter((v) => v.available);
  return view ? there.filter((v) => v.id === view) : there;
}

/** Where a new map goes: the vault being looked at if this coach can write there, else the default. */
export function targetVault(vaults: VaultInfo[], view: string): VaultInfo | undefined {
  const viewed = vaults.find((v) => v.id === view && v.available && v.writable);
  return viewed ?? vaults.find((v) => v.isDefault && v.available && v.writable) ?? vaults.find((v) => v.available && v.writable);
}

/** Opens a page or map in Obsidian; says so if Obsidian isn't on this computer. */
export async function openInObsidian(vault: string, path: string): Promise<void> {
  if (!(await window.matNotes.systems.openInObsidian(vault, path)))
    useApp.getState().notify('Obsidian isn’t installed on this computer, so the file can’t be opened there.');
}
