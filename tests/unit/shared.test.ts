import { describe, expect, it } from 'vitest';
import { Channels } from '@shared/api';
import { TOOLS } from '@shared/tools';

describe('the tool list', () => {
  it('offers the three tools in priority order', () => {
    expect(TOOLS.map((t) => t.id)).toEqual(['review', 'recap', 'editor']);
  });

  it('gives every tool a name and a blurb', () => {
    for (const tool of TOOLS) {
      expect(tool.name.trim()).not.toBe('');
      expect(tool.blurb.trim()).not.toBe('');
    }
  });

  it('has no duplicate ids', () => {
    expect(new Set(TOOLS.map((t) => t.id)).size).toBe(TOOLS.length);
  });

  it('gives every tool at least one sub-tab, with distinct ids', () => {
    for (const tool of TOOLS) {
      expect(tool.tabs.length).toBeGreaterThan(0);
      expect(new Set(tool.tabs.map((t) => t.id)).size).toBe(tool.tabs.length);
    }
  });

  it('has every tool live', () => {
    expect(TOOLS.filter((t) => t.ready).map((t) => t.id)).toEqual(['review', 'recap', 'editor']);
    expect(TOOLS.find((t) => t.id === 'editor')!.tabs.map((t) => t.name)).toEqual(['Clips', 'Clipper', 'Downloader']);
    expect(TOOLS.find((t) => t.id === 'review')!.tabs.map((t) => t.name)).toEqual(['Sessions', 'Review', 'Summary']);
  });
});

describe('the IPC channels', () => {
  it('are all distinct', () => {
    const names = Object.values(Channels);
    expect(new Set(names).size).toBe(names.length);
  });
});
