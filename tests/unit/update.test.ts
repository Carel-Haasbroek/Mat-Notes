import { describe, expect, it } from 'vitest';
import { isNewer, parseRelease } from '../../src/shared/api';

describe('parseRelease', () => {
  it('reads the tag without its v, and the release page', () => {
    expect(parseRelease(JSON.stringify({ tag_name: 'v0.2.0', html_url: 'https://github.com/Carel-Haasbroek/Mat-Notes/releases/tag/v0.2.0' })))
      .toEqual({ latest: '0.2.0', url: 'https://github.com/Carel-Haasbroek/Mat-Notes/releases/tag/v0.2.0' });
  });
  it('is null for anything that is not a release, never an error', () => {
    expect(parseRelease('not json')).toBeNull();
    expect(parseRelease('{"message":"API rate limit exceeded"}')).toBeNull();
    expect(parseRelease('null')).toBeNull();
  });
  it('only ever offers a GitHub page to open', () => {
    expect(parseRelease(JSON.stringify({ tag_name: 'v9.9.9', html_url: 'https://example.com/x' }))).toBeNull();
  });
});

describe('isNewer', () => {
  it('compares versions number by number', () => {
    expect(isNewer('0.1.10', '0.1.9')).toBe(true);
    expect(isNewer('1.0.0', '0.9.9')).toBe(true);
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.1.0', '0.2.0')).toBe(false);
    expect(isNewer('0.2', '0.1.5')).toBe(true);
  });
});
