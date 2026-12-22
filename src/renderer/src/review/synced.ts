import { MAIN, angleTime, needsResync, rangeStatus, type RangeStatus } from '@shared/angles';
import type { Player } from './player';

/*
 * Several camera angles on one session timeline, behind the same Player interface the
 * Review page already drives - so notes, the overlay, pause at notes and the controls
 * all keep working in session time without knowing angles exist.
 *
 * One angle is "large": its clock leads, its sound plays, it is drawn on. Every other
 * angle follows: started, stopped and seeked with it, and quietly re-seeked whenever it
 * drifts past its limit (0.1 s for a file, 0.3 s for YouTube). An angle the moment is
 * outside of - not started yet, or already ended - is held still and reported, so its
 * tile can say so.
 *
 * Session time is the main video's time; an angle's own time is session time plus its
 * offset. The timeline's length is the main video's.
 */

interface Slot {
  id: string;
  player: Player;
  offset: number;
  ready: boolean;
  status: RangeStatus;
  /** when it was last seeked, so a seek still settling is not taken for drift */
  seekedAt: number;
}

export interface SyncedPlayer extends Player {
  /** the angle on screen large: MAIN, or an angle's id */
  lead(): string;
  /** makes an angle large; false if it is not ready, or the moment is outside it */
  setLead(id: string): boolean;
  add(id: string, player: Player, offset: number): void;
  remove(id: string): void;
  has(id: string): boolean;
  setOffset(id: string, offset: number): void;
  /** not started, on, or ended, at the current moment */
  status(id: string): RangeStatus;
  isReady(id: string): boolean;
  /** an angle's own clock and controls, for lining up */
  angle(id: string): Player | null;
  /** off while lining up: angles stay where they are put */
  setLocked(locked: boolean): void;
  /** called when an angle's status, readiness or the lead changes */
  onAngles: (() => void) | null;
}

const SEEK_SETTLE = 700;

export function createSynced(main: Player): SyncedPlayer {
  const slots = new Map<string, Slot>();
  let leadId = MAIN;
  let locked = true;
  let wantPlaying = false;
  let volume = 1;
  let muted = false;
  let rate = 1;

  const api = { onReady: null, onTick: null, onPlayState: null, onError: null, onAngles: null } as unknown as SyncedPlayer;
  api.kind = main.kind;
  if (main.segment) api.segment = main.segment;

  const lead = (): Slot => slots.get(leadId) ?? slots.get(MAIN)!;
  const changed = () => api.onAngles?.();
  const now = () => Date.now();

  const sound = (s: Slot) => {
    if (s.id === leadId) {
      s.player.setVolume(volume);
      s.player.setMuted(muted);
    } else s.player.setMuted(true);
  };

  /* the session time the lead's clock says */
  const sessionTime = (): number => {
    const l = lead();
    return l.player.getTime() - l.offset;
  };

  /* puts a following angle where the session time says it should be */
  const follow = (s: Slot, t: number, force: boolean) => {
    if (s.id === leadId || !s.ready) return;
    const status = rangeStatus(t, s.offset, s.player.getDuration());
    if (status !== s.status) {
      s.status = status;
      changed();
    }
    if (!locked && !force) return;
    const expected = angleTime(t, s.offset);
    if (status !== 'on') {
      if (!s.player.isPaused()) s.player.pause();
      if (force) {
        s.player.setTime(status === 'before' ? 0 : Math.max(0, s.player.getDuration() - 0.05));
        s.seekedAt = now();
      }
      return;
    }
    const settling = now() - s.seekedAt < SEEK_SETTLE;
    if (force || (!settling && needsResync(s.player.getTime(), expected, s.player.kind))) {
      s.player.setTime(expected);
      s.seekedAt = now();
    }
    if (wantPlaying && s.player.isPaused()) s.player.play();
    if (!wantPlaying && !s.player.isPaused()) s.player.pause();
  };

  const followAll = (t: number, force = false) => {
    for (const s of slots.values()) follow(s, t, force);
  };

  const wire = (s: Slot) => {
    const p = s.player;
    p.onReady = () => {
      s.ready = true;
      p.setRate(rate);
      sound(s);
      if (s.id === MAIN) api.onReady?.();
      else follow(s, sessionTime(), true);
      changed();
    };
    p.onTick = (time) => {
      if (s.id !== leadId) return;
      const t = time - s.offset;
      api.onTick?.(t);
      followAll(t);
    };
    p.onPlayState = (playing) => {
      if (s.id !== leadId) return;
      wantPlaying = playing;
      api.onPlayState?.(playing);
      if (locked) followAll(sessionTime());
    };
    p.onError = (msg) => {
      if (s.id === MAIN) api.onError?.(msg);
      else {
        s.ready = false;
        changed();
      }
    };
  };

  const mainSlot: Slot = { id: MAIN, player: main, offset: 0, ready: false, status: 'on', seekedAt: 0 };
  slots.set(MAIN, mainSlot);
  wire(mainSlot);

  Object.assign(api, {
    play: () => {
      wantPlaying = true;
      lead().player.play();
      if (locked) followAll(sessionTime());
    },
    pause: () => {
      wantPlaying = false;
      for (const s of slots.values()) if (!s.player.isPaused()) s.player.pause();
    },
    isPaused: () => lead().player.isPaused(),
    getTime: () => Math.max(0, sessionTime()),
    setTime: (t: number) => {
      const l = lead();
      l.player.setTime(Math.max(0, angleTime(t, l.offset)));
      l.seekedAt = now();
      followAll(t, true);
    },
    getDuration: () => main.getDuration(),
    getAspect: () => lead().player.getAspect(),
    getTitle: () => main.getTitle(),
    getRate: () => rate,
    setRate: (r: number) => {
      rate = r;
      for (const s of slots.values()) s.player.setRate(r);
    },
    getVolume: () => volume,
    setVolume: (v: number) => {
      volume = v;
      sound(lead());
    },
    isMuted: () => muted,
    setMuted: (m: boolean) => {
      muted = m;
      sound(lead());
    },
    canCaptureFrame: () => lead().player.canCaptureFrame(),
    captureFrame: (c: CanvasRenderingContext2D, w: number, h: number, deg: number) => lead().player.captureFrame(c, w, h, deg),
    destroy: () => {
      for (const s of slots.values()) s.player.destroy();
      slots.clear();
    },

    lead: () => leadId,
    setLead: (id: string) => {
      const s = slots.get(id);
      if (!s || id === leadId) return !!s;
      if (!s.ready) return false;
      const t = sessionTime();
      if (id !== MAIN && rangeStatus(t, s.offset, s.player.getDuration()) !== 'on') return false;
      const was = lead();
      const playing = wantPlaying;
      leadId = id;
      s.status = 'on';
      sound(was);
      sound(s);
      s.player.setTime(angleTime(t, s.offset));
      s.seekedAt = now();
      if (playing) s.player.play();
      follow(was, t, true);
      changed();
      return true;
    },
    add: (id: string, player: Player, offset: number) => {
      slots.get(id)?.player.destroy();
      const s: Slot = { id, player, offset, ready: false, status: 'on', seekedAt: 0 };
      slots.set(id, s);
      wire(s);
      player.setMuted(true);
      changed();
    },
    remove: (id: string) => {
      if (id === MAIN) return;
      const s = slots.get(id);
      if (!s) return;
      if (leadId === id) api.setLead(MAIN);
      if (leadId === id) leadId = MAIN;
      s.player.destroy();
      slots.delete(id);
      changed();
    },
    has: (id: string) => slots.has(id),
    setOffset: (id: string, offset: number) => {
      const s = slots.get(id);
      if (!s || id === MAIN) return;
      const t = sessionTime();
      s.offset = offset;
      /* the lead keeps its picture and the session moment under it moves; a follower
         moves to the moment */
      if (id === leadId) followAll(sessionTime(), true);
      else follow(s, t, true);
    },
    status: (id: string) => slots.get(id)?.status ?? 'on',
    isReady: (id: string) => !!slots.get(id)?.ready,
    angle: (id: string) => slots.get(id)?.player ?? null,
    setLocked: (l: boolean) => {
      locked = l;
      if (l) followAll(sessionTime(), true);
      else api.pause();
    }
  });
  return api;
}
