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
});

describe('the IPC channels', () => {
  it('are all distinct', () => {
    const names = Object.values(Channels);
    expect(new Set(names).size).toBe(names.length);
  });
});
