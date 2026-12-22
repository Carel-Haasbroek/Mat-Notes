/*
 * The two kinds of video a session plays, behind one interface: a local file in a
 * <video>, and YouTube through its iframe API. Ported from Video Notes (app.js), with
 * its hard-won YouTube workarounds kept as they were.
 */

export interface Player {
  kind: 'file' | 'youtube';
  segment?: { start: number; end: number };
  onReady: (() => void) | null;
  onTick: ((t: number) => void) | null;
  onPlayState: ((playing: boolean) => void) | null;
  onError: ((message: string) => void) | null;
  play(): void;
  pause(): void;
  isPaused(): boolean;
  getTime(): number;
  setTime(t: number): void;
  getDuration(): number;
  getAspect(): { w: number; h: number } | null;
  getTitle(): string;
  getRate(): number;
  setRate(r: number): void;
  getVolume(): number;
  setVolume(v: number): void;
  isMuted(): boolean;
  setMuted(m: boolean): void;
  canCaptureFrame(): boolean;
  captureFrame(c: CanvasRenderingContext2D, w: number, h: number, deg: number): void;
  destroy(): void;
}

function hooks() {
  return { onReady: null, onTick: null, onPlayState: null, onError: null } as Pick<Player, 'onReady' | 'onTick' | 'onPlayState' | 'onError'>;
}

/* ---------- a video file, streamed from the main process ---------- */

export function createFileSource(video: HTMLVideoElement, url: string): Player {
  const api = hooks() as Player;
  api.kind = 'file';
  const onMeta = () => api.onReady?.();
  const onTU = () => api.onTick?.(video.currentTime || 0);
  const onPlay = () => api.onPlayState?.(true);
  const onPause = () => api.onPlayState?.(false);
  const onErr = () => api.onError?.('That video file could not be played. It may be in a format this player cannot decode.');

  video.addEventListener('loadedmetadata', onMeta);
  video.addEventListener('timeupdate', onTU);
  video.addEventListener('play', onPlay);
  video.addEventListener('pause', onPause);
  video.addEventListener('error', onErr);
  video.src = url;
  video.load();

  Object.assign(api, {
    play: () => void video.play().catch(() => undefined),
    pause: () => video.pause(),
    isPaused: () => video.paused,
    getTime: () => video.currentTime || 0,
    setTime: (t: number) => {
      video.currentTime = t;
    },
    getDuration: () => (Number.isFinite(video.duration) ? video.duration : 0),
    getAspect: () => (video.videoWidth ? { w: video.videoWidth, h: video.videoHeight } : null),
    getTitle: () => '',
    getRate: () => video.playbackRate,
    setRate: (r: number) => {
      video.playbackRate = r;
    },
    getVolume: () => video.volume,
    setVolume: (v: number) => {
      video.volume = v;
    },
    isMuted: () => video.muted,
    setMuted: (m: boolean) => {
      video.muted = !!m;
    },
    canCaptureFrame: () => true,
    captureFrame: (c: CanvasRenderingContext2D, w: number, h: number, deg: number) => {
      if (!deg) {
        c.drawImage(video, 0, 0, w, h);
        return;
      }
      /* into a canvas already sized for the turned picture */
      c.save();
      c.translate(w / 2, h / 2);
      c.rotate((deg * Math.PI) / 180);
      const quarter = deg === 90 || deg === 270;
      const dw = quarter ? h : w;
      const dh = quarter ? w : h;
      c.drawImage(video, -dw / 2, -dh / 2, dw, dh);
      c.restore();
    },
    destroy: () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('timeupdate', onTU);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('error', onErr);
      try {
        video.pause();
      } catch {
        /* already gone */
      }
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        /* nothing to unload */
      }
    }
  });
  return api;
}

/* ---------- YouTube ---------- */

/* the parts of the iframe API this uses */
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(t: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getPlaybackRate(): number;
  setPlaybackRate(r: number): void;
  getVolume(): number;
  setVolume(v: number): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  getVideoData?(): { title?: string };
  destroy(): void;
}
interface YTNamespace {
  Player: new (el: HTMLElement | string, opts: unknown) => YTPlayer;
  PlayerState: { PLAYING: number; PAUSED: number; ENDED: number };
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApi: Promise<YTNamespace> | null = null;
function loadYouTubeApi(): Promise<YTNamespace> {
  if (ytApi) return ytApi;
  ytApi = new Promise<YTNamespace>((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT!);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => reject(new Error('Could not reach YouTube. Check the internet connection.'));
    document.head.appendChild(s);
    setTimeout(() => {
      if (!window.YT?.Player) reject(new Error('The YouTube player did not load. Check the internet connection.'));
    }, 12000);
  }).catch((err: Error) => {
    ytApi = null;
    throw err;
  });
  return ytApi;
}

function ytErrorText(code: number): string {
  if (code === 2) return 'That video id is not valid.';
  if (code === 5) return 'YouTube could not play that video here.';
  if (code === 100) return 'That video is private or no longer available.';
  if (code === 101 || code === 150) return 'The owner of that video has turned off embedding, so it cannot be reviewed here.';
  return 'YouTube reported an error loading that video.';
}

export function createYouTubeSource(holder: HTMLElement, videoId: string, startAt = 0, endAt = 0): Player {
  const api = hooks() as Player;
  api.kind = 'youtube';
  let yt: YTPlayer | null = null;
  let YT: YTNamespace | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let dead = false;
  let dur = 0;
  let title = '';
  /* YT.seekTo() starts playback unless the player is already paused, which would wipe
     a note's overlay the moment you jump to it. pauseRequested records what we asked
     for; repauseUntil is the short window in which an unwanted PLAYING is pushed back. */
  let pauseRequested = false;
  let repauseUntil = 0;
  /* sound and speed can be set before the player is ready; applied on load */
  let pendingVolume = 1;
  let pendingMuted = false;
  let pendingRate = 1;

  holder.innerHTML = '';
  const frame = document.createElement('div');
  holder.appendChild(frame);

  const tick = () => {
    if (!yt || dead) return;
    const d = yt.getDuration?.() || 0;
    if (d) dur = d;
    api.onTick?.(yt.getCurrentTime() || 0);
  };

  const vars: Record<string, unknown> = { playsinline: 1, rel: 0, modestbranding: 1, start: Math.floor(startAt || 0) };
  if (endAt) vars.end = Math.ceil(endAt);
  /* the window is served from http://127.0.0.1, which is what lets YouTube embed */
  if (location.protocol === 'http:' || location.protocol === 'https:') vars.origin = location.origin;

  loadYouTubeApi()
    .then((ns) => {
      if (dead) return;
      YT = ns;
      yt = new ns.Player(frame, {
        videoId,
        playerVars: vars,
        events: {
          onReady: () => {
            if (dead || !yt) return;
            dur = yt.getDuration() || 0;
            try {
              title = yt.getVideoData?.()?.title || '';
              yt.setVolume(Math.round(pendingVolume * 100));
              if (pendingMuted) yt.mute();
              else yt.unMute();
              yt.setPlaybackRate(pendingRate);
            } catch {
              /* the player is not quite ready; the pending values stay */
            }
            if (startAt) yt.seekTo(startAt, true);
            timer = setInterval(tick, 150);
            api.onReady?.();
          },
          onStateChange: (e: { data: number }) => {
            if (dead || !yt || !YT) return;
            if (!title) {
              try {
                title = yt.getVideoData?.()?.title || '';
              } catch {
                /* later */
              }
            }
            if (e.data === YT.PlayerState.PLAYING) {
              if (repauseUntil && Date.now() < repauseUntil) {
                repauseUntil = 0;
                yt.pauseVideo();
                return;
              }
              pauseRequested = false;
              dur = yt.getDuration() || dur;
              api.onPlayState?.(true);
            } else if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.ENDED) {
              api.onPlayState?.(false);
            }
          },
          onError: (e: { data: number }) => {
            if (!dead) api.onError?.(ytErrorText(e.data));
          }
        }
      });
    })
    .catch((err: Error) => {
      if (!dead) api.onError?.(err.message);
    });

  Object.assign(api, {
    play: () => {
      pauseRequested = false;
      repauseUntil = 0;
      yt?.playVideo?.();
    },
    pause: () => {
      pauseRequested = true;
      yt?.pauseVideo?.();
    },
    isPaused: () => !yt?.getPlayerState || yt.getPlayerState() !== 1,
    getTime: () => yt?.getCurrentTime?.() || 0,
    setTime: (t: number) => {
      if (!yt?.seekTo || !YT) return;
      const state = yt.getPlayerState();
      /* Seeking a playing player keeps it playing, so settle it into PAUSED first and
         seek after; otherwise a jump to a note plays straight through the moment. */
      if (pauseRequested && state === YT.PlayerState.PLAYING) {
        yt.pauseVideo();
        let tries = 0;
        const wait = setInterval(() => {
          if (dead || !yt || !YT) return clearInterval(wait);
          if (yt.getPlayerState() === YT.PlayerState.PAUSED || ++tries > 20) {
            clearInterval(wait);
            yt.seekTo(t, true);
          }
        }, 50);
        return;
      }
      /* from unstarted, cued or buffering, seekTo starts playback on its own */
      if (pauseRequested || state !== YT.PlayerState.PLAYING) repauseUntil = Date.now() + 2500;
      yt.seekTo(t, true);
    },
    getDuration: () => dur,
    getAspect: () => null,
    getTitle: () => title,
    getRate: () => yt?.getPlaybackRate?.() ?? pendingRate,
    setRate: (r: number) => {
      pendingRate = r;
      yt?.setPlaybackRate?.(r);
    },
    /* YouTube speaks 0..100; the rest of the app speaks 0..1 */
    getVolume: () => (yt?.getVolume ? yt.getVolume() / 100 : pendingVolume),
    setVolume: (v: number) => {
      pendingVolume = v;
      yt?.setVolume?.(Math.round(v * 100));
    },
    isMuted: () => yt?.isMuted?.() ?? pendingMuted,
    setMuted: (m: boolean) => {
      pendingMuted = !!m;
      if (!yt) return;
      if (m) yt.mute?.();
      else yt.unMute?.();
    },
    canCaptureFrame: () => false,
    captureFrame: () => undefined,
    destroy: () => {
      dead = true;
      if (timer) clearInterval(timer);
      timer = null;
      try {
        yt?.destroy?.();
      } catch {
        /* already gone */
      }
      yt = null;
      holder.innerHTML = '';
    }
  });
  return api;
}

/*
 * A segment of a YouTube video as its own session: time 0 is the segment's start, and
 * playback stops at its end. Everything else passes through.
 */
export function clipSource(inner: Player, start: number, end: number): Player {
  const span = Math.max(0.1, end - start);
  const clamp = (t: number) => Math.min(span, Math.max(0, t));
  const api = hooks() as Player;
  Object.assign(api, {
    kind: 'youtube' as const,
    segment: { start, end },
    play: () => inner.play(),
    pause: () => inner.pause(),
    isPaused: () => inner.isPaused(),
    getTime: () => clamp(inner.getTime() - start),
    setTime: (t: number) => inner.setTime(start + clamp(t)),
    getDuration: () => span,
    getAspect: () => inner.getAspect(),
    getTitle: () => inner.getTitle(),
    getRate: () => inner.getRate(),
    setRate: (r: number) => inner.setRate(r),
    getVolume: () => inner.getVolume(),
    setVolume: (v: number) => inner.setVolume(v),
    isMuted: () => inner.isMuted(),
    setMuted: (m: boolean) => inner.setMuted(m),
    canCaptureFrame: () => inner.canCaptureFrame(),
    captureFrame: (c: CanvasRenderingContext2D, w: number, h: number, deg: number) => inner.captureFrame(c, w, h, deg),
    destroy: () => inner.destroy()
  });

  inner.onReady = () => {
    /* land on the segment, not the video's own beginning */
    inner.setTime(start);
    api.onReady?.();
  };
  /* YouTube's end is approximate, so stop on our own boundary too. Fire once, and re-arm
     only once the playhead is back inside: an unlatched check pins the clip at its end. */
  let stoppedAtEnd = false;
  inner.onTick = (t) => {
    if (t < end - 0.15) stoppedAtEnd = false;
    if (!stoppedAtEnd && t >= end - 0.05 && !inner.isPaused()) {
      stoppedAtEnd = true;
      inner.pause();
    }
    api.onTick?.(clamp(t - start));
  };
  inner.onPlayState = (p) => api.onPlayState?.(p);
  inner.onError = (m) => api.onError?.(m);
  return api;
}
