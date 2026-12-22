import { describe, expect, it, vi } from 'vitest';
import type { Player } from '../../src/renderer/src/review/player';
import { createSynced } from '../../src/renderer/src/review/synced';

/* A player whose clock the test moves by hand. */
function fake(kind: 'file' | 'youtube', duration: number) {
  const st = { t: 0, paused: true, muted: false, volume: 1, rate: 1, seeks: 0 };
  const p = {
    kind,
    onReady: null,
    onTick: null,
    onPlayState: null,
    onError: null,
    play: () => {
      st.paused = false;
      p.onPlayState?.(true);
    },
    pause: () => {
      st.paused = true;
      p.onPlayState?.(false);
    },
    isPaused: () => st.paused,
    getTime: () => st.t,
    setTime: (t: number) => {
      st.t = t;
      st.seeks++;
    },
    getDuration: () => duration,
    getAspect: () => null,
    getTitle: () => '',
    getRate: () => st.rate,
    setRate: (r: number) => {
      st.rate = r;
    },
    getVolume: () => st.volume,
    setVolume: (v: number) => {
      st.volume = v;
    },
    isMuted: () => st.muted,
    setMuted: (m: boolean) => {
      st.muted = m;
    },
    canCaptureFrame: () => kind === 'file',
    captureFrame: () => undefined,
    destroy: () => undefined
  } as Player;
  /* plays forward by dt seconds, the way a real player's clock and ticks would */
  const advance = (dt: number) => {
    if (!st.paused) st.t += dt;
    p.onTick?.(st.t);
  };
  return { p, st, advance };
}

describe('synced angles', () => {
  it('angles follow the main video, offset, and with no sound', () => {
    vi.useFakeTimers();
    const main = fake('file', 60);
    const side = fake('file', 70);
    const s = createSynced(main.p);
    s.add('a1', side.p, 3);
    main.p.onReady?.();
    side.p.onReady?.();
    expect(side.st.muted).toBe(true);
    expect(side.st.t).toBe(3); /* session 0 is 3 s into the side camera */

    s.setTime(10);
    expect(main.st.t).toBe(10);
    expect(side.st.t).toBe(13);

    s.play();
    expect(side.st.paused).toBe(false);
    s.setRate(0.5);
    expect(side.st.rate).toBe(0.5);
    vi.useRealTimers();
  });

  it('re-seeks an angle that drifts, once the last seek has settled', () => {
    vi.useFakeTimers();
    const main = fake('file', 60);
    const side = fake('file', 60);
    const s = createSynced(main.p);
    s.add('a1', side.p, 0);
    main.p.onReady?.();
    side.p.onReady?.();
    s.play();
    vi.advanceTimersByTime(1000);
    side.st.t = 0.05; /* small drift: left alone */
    main.st.t = 0;
    main.advance(0);
    const seeks = side.st.seeks;
    expect(side.st.seeks).toBe(seeks);
    side.st.t = 2; /* 2 s out */
    main.advance(0);
    expect(side.st.t).toBe(0);
    expect(side.st.seeks).toBe(seeks + 1);
    vi.useRealTimers();
  });

  it('an angle before its start, or past its end, is held and reported', () => {
    const main = fake('file', 60);
    const late = fake('youtube', 20);
    const s = createSynced(main.p);
    const seen = vi.fn();
    s.onAngles = seen;
    s.add('a1', late.p, -5); /* started filming 5 s after the main camera */
    main.p.onReady?.();
    late.p.onReady?.();
    s.setTime(2);
    expect(s.status('a1')).toBe('before');
    expect(late.st.paused).toBe(true);
    s.setTime(8);
    expect(s.status('a1')).toBe('on');
    expect(late.st.t).toBe(3);
    s.setTime(40);
    expect(s.status('a1')).toBe('after');
    expect(seen).toHaveBeenCalled();
    /* and it cannot be made large while the moment is outside it */
    expect(s.setLead('a1')).toBe(false);
  });

  it('swapping the large angle moves the clock and the sound with it', () => {
    vi.useFakeTimers();
    const main = fake('file', 60);
    const side = fake('file', 60);
    const s = createSynced(main.p);
    s.add('a1', side.p, 2);
    main.p.onReady?.();
    side.p.onReady?.();
    s.setVolume(0.7);
    s.setTime(10);
    expect(s.setLead('a1')).toBe(true);
    expect(s.lead()).toBe('a1');
    expect(side.st.muted).toBe(false);
    expect(side.st.volume).toBe(0.7);
    expect(main.st.muted).toBe(true);
    /* session time now reads from the side camera's clock */
    side.st.t = 15;
    expect(s.getTime()).toBe(13);
    const ticks: number[] = [];
    s.onTick = (t) => ticks.push(t);
    vi.advanceTimersByTime(1000); /* past the swap's own seek settling */
    side.advance(0);
    expect(ticks).toEqual([13]);
    expect(main.st.t).toBe(13);
    /* removing the large angle hands back to the main video */
    s.remove('a1');
    expect(s.lead()).toBe('main');
    vi.useRealTimers();
  });

  it('while lining up, angles stay where they are put', () => {
    const main = fake('file', 60);
    const side = fake('file', 60);
    const s = createSynced(main.p);
    s.add('a1', side.p, 0);
    main.p.onReady?.();
    side.p.onReady?.();
    s.setLocked(false);
    s.angle('a1')!.setTime(7.5);
    main.st.t = 4;
    main.advance(0);
    expect(side.st.t).toBe(7.5);
    s.setOffset('a1', 3.5);
    s.setLocked(true);
    s.setTime(4);
    expect(side.st.t).toBe(7.5);
  });
});
