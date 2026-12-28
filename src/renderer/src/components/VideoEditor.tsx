import { isKey } from '@shared/help';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorProgress, ProbeInfo, ToolStatus, VideoFile } from '@shared/api';
import { ANGLES_PREFIX, MAIN, parseAngles, type Angle } from '@shared/angles';
import { ASPECTS, act, boxForRatio, moveBox, normaliseEdit, orientedSize, resizeBox, SPEEDS, speedText, summaryOf, totalTurn, withCrop, withMute, withSpeed, type ClipEdit, type Crop, type Turn } from '@shared/clipEdit';
import { CLIPS_PREFIX, byStart, clipAngle, clipFromMarks, clipsRecord, clock, cutSpec, parseClips, trimClip, type Clip, type ClipPlace } from '@shared/clips';
import { entryName, siblingKey, vaultOfEntry } from '@shared/sessions';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { create } from 'zustand';
import styles from './VideoEditor.module.css';

/* A link handed from the Clips page to the Download page. */
const useEditorHandoff = create<{ link: string; seq: number; hand(link: string): void }>((set, get) => ({
  link: '',
  seq: 0,
  hand: (link) => set({ link, seq: get().seq + 1 })
}));

/* Progress reports from the main process, by id. */
function useProgress(kind: EditorProgress['kind']): Record<string, EditorProgress> {
  const [map, setMap] = useState<Record<string, EditorProgress>>({});
  useEffect(
    () =>
      window.matNotes.editor.onProgress((p) => {
        if (p.kind === kind) setMap((m) => ({ ...m, [p.id]: p }));
      }),
    [kind]
  );
  return map;
}

const fmtBytes = (n: number): string => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const fmtLen = (s: number): string => (s < 60 ? (Math.round(s * 10) / 10).toString() + ' s' : clock(s));
const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) + 1);

/** A video the editor can play: the session's own, or one of its file angles. */
interface Source {
  id: string;
  label: string;
  video: VideoFile | null;
  /** seconds: video time = session time + shift */
  shift: number;
  rotation: number;
}

/* ====================================================================================
 * Clipper: marking stretches of the open session and cutting them out as videos.
 * ==================================================================================== */
export function ClipperPage(props: { active: boolean }) {
  const current = useSessions((s) => s.current);
  const setLocalCopy = useSessions((s) => s.setLocalCopy);
  const showSubTab = useApp((s) => s.showSubTab);
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const notify = useApp((s) => s.notify);
  const hand = useEditorHandoff((s) => s.hand);

  const entry = current?.entry ?? null;
  const key = entry?.key ?? '';
  const vaultId = entry ? vaultOfEntry(entry, useApp.getState().vaults[0]?.id ?? '') : '';
  /* this computer's downloaded copy; an older build kept it in the session list */
  const localCopy = (key && prefs.localCopies[key]) || (typeof entry?.localCopy === 'string' ? entry.localCopy : '');

  /* the recent sessions below come from the list, which may not have been read yet */
  useEffect(() => {
    void useSessions.getState().ensureLoaded();
  }, []);

  const [mainVideo, setMainVideo] = useState<VideoFile | null>(null);
  const [angles, setAngles] = useState<Angle[]>([]);
  const [angleFiles, setAngleFiles] = useState<Record<string, VideoFile | null>>({});
  const [clips, setClips] = useState<Clip[]>([]);
  const [writable, setWritable] = useState(true);
  const [sourceId, setSourceId] = useState(MAIN);
  const [selected, setSelected] = useState<string | null>(null);
  const [markIn, setMarkIn] = useState<number | null>(null);
  const [markOut, setMarkOut] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; path: string; embed?: string }[]>([]);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [aspect, setAspect] = useState('free');
  const progress = useProgress('cut');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const bindVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoEl(el);
  }, []);
  /* the stage is drawn only once there is a session, so it is watched from when it appears */
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [stage, setStage] = useState({ w: 640, h: 360 });
  const stopAt = useRef<number | null>(null);
  /* a clip to play once the angle it was marked on has loaded (session times) */
  const pendingPlay = useRef<{ start: number; end: number } | null>(null);
  const cancelAll = useRef(false);

  /* ---------- what the session has ---------- */
  useEffect(() => {
    let gone = false;
    setClips([]);
    setAngles([]);
    setAngleFiles({});
    setSelected(null);
    setMarkIn(null);
    setMarkOut(null);
    setSourceId(MAIN);
    setSaved([]);
    setFailed({});
    if (!key) return;
    void (async () => {
      const [rawClips, rawAngles, canWrite] = await Promise.all([
        window.matNotes.store.get(siblingKey(key, CLIPS_PREFIX)),
        window.matNotes.store.get(siblingKey(key, ANGLES_PREFIX)),
        window.matNotes.sessions.writable(key).catch(() => true)
      ]);
      if (gone) return;
      setClips(parseClips(rawClips));
      const found = parseAngles(rawAngles);
      setAngles(found);
      setWritable(canWrite !== false);
      const files: Record<string, VideoFile | null> = {};
      for (const a of found) if (a.kind === 'file' && a.filePath) files[a.id] = await window.matNotes.video.stat(a.filePath);
      if (!gone) setAngleFiles(files);
    })();
    return () => {
      gone = true;
    };
  }, [key]);

  /* the session's own video: its file, or the downloaded copy of its YouTube video */
  useEffect(() => {
    let gone = false;
    if (current?.video) setMainVideo(current.video);
    else if (localCopy) void window.matNotes.video.stat(localCopy).then((v) => !gone && setMainVideo(v));
    else setMainVideo(null);
    return () => {
      gone = true;
    };
  }, [current?.video, localCopy]);

  const sources = useMemo<Source[]>(() => {
    const out: Source[] = [{ id: MAIN, label: 'Main video', video: mainVideo, shift: entry?.segment?.start ?? 0, rotation: Number(entry?.rotation) || 0 }];
    for (const a of angles) {
      if (a.kind !== 'file') continue;
      out.push({ id: a.id, label: a.label, video: angleFiles[a.id] ?? null, shift: a.offset, rotation: a.rotation ?? 0 });
    }
    return out;
  }, [mainVideo, angles, angleFiles, entry?.segment?.start, entry?.rotation]);

  const clip = clips.find((c) => c.id === selected) ?? null;
  /* a picked clip plays from the angle it was marked on */
  const shownId = clip ? (clipAngle(clip, angles)?.id ?? MAIN) : sourceId;
  const source = sources.find((s) => s.id === shownId) ?? sources[0]!;
  const edit = clip ? (normaliseEdit(clip.edit) ?? null) : null;

  /* ---------- the player ---------- */
  const toVideo = (sessionTime: number): number => Math.max(0, sessionTime + source.shift);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const was = time;
    setNatural(null);
    setPlaying(false);
    if (!source.video) {
      v.removeAttribute('src');
      v.load();
      return;
    }
    v.src = source.video.url;
    const onMeta = (): void => {
      setNatural({ w: v.videoWidth, h: v.videoHeight });
      setDuration(v.duration || 0);
      /* a clip asked to play on this angle starts at its own start, not where we were */
      const p = pendingPlay.current;
      pendingPlay.current = null;
      v.currentTime = Math.max(0, (p ? p.start : was) + source.shift);
      if (p) {
        stopAt.current = p.end;
        void v.play();
      }
    };
    v.addEventListener('loadedmetadata', onMeta, { once: true });
    return () => v.removeEventListener('loadedmetadata', onMeta);
  }, [source.video?.url, videoEl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    const tick = (): void => {
      const t = v.currentTime - source.shift;
      setTime(t);
      if (stopAt.current !== null && t >= stopAt.current) {
        stopAt.current = null;
        v.pause();
      }
      if (!v.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = (): void => {
      setPlaying(true);
      raf = requestAnimationFrame(tick);
    };
    const onPause = (): void => {
      setPlaying(false);
      cancelAnimationFrame(raf);
      tick();
    };
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', tick);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('seeked', tick);
    };
  }, [source.shift, videoEl]);

  /* a picked clip previews at its speed and with its sound, as it will be saved */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.playbackRate = edit?.speed ?? 1;
    v.muted = !!edit?.mute;
  }, [edit?.speed, edit?.mute, videoEl]);

  useEffect(() => {
    if (!props.active) videoRef.current?.pause();
  }, [props.active]);

  const seek = (t: number): void => {
    const v = videoRef.current;
    if (!v || !source.video) return;
    v.currentTime = toVideo(t);
    setTime(t);
  };
  const togglePlay = (): void => {
    const v = videoRef.current;
    if (!v || !source.video) return;
    if (v.paused) {
      stopAt.current = null;
      void v.play();
    } else v.pause();
  };
  const playClip = (c: Clip): void => {
    setSelected(c.id);
    /* marked on another angle: the video changes, and plays once the new one has loaded */
    const target = sources.find((x) => x.id === (clipAngle(c, angles)?.id ?? MAIN));
    if (target?.video && target.video.url !== source.video?.url) {
      pendingPlay.current = { start: c.start, end: c.end };
      return;
    }
    pendingPlay.current = null;
    requestAnimationFrame(() => {
      const v = videoRef.current;
      if (!v) return;
      const a = clipAngle(c, angles);
      v.currentTime = Math.max(0, c.start + (a ? a.offset : (entry?.segment?.start ?? 0)));
      stopAt.current = c.end;
      void v.play();
    });
  };

  /* how big the stage is, to fit the turned picture and draw the crop on it */
  useEffect(() => {
    const el = stageEl;
    if (!el) return;
    const measure = (): void => setStage({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageEl]);

  const turn = totalTurn(source.rotation, edit);
  const nat = natural ?? { w: 16, h: 9 };
  const oriented = orientedSize(nat.w, nat.h, turn);
  const k = Math.min(stage.w / oriented.w, stage.h / oriented.h) || 1;
  const frame = { w: oriented.w * k, h: oriented.h * k };
  const videoStyle: React.CSSProperties = {
    width: nat.w * k,
    height: nat.h * k,
    transform: `translate(-50%, -50%) ${edit?.mirror ? 'scaleX(-1) ' : ''}rotate(${turn}deg)`
  };

  /* ---------- clips, saved as they change ---------- */
  const saveClips = useCallback(
    async (changed: Clip[], removed: string[] = []): Promise<boolean> => {
      if (!key) return false;
      const ok = await window.matNotes.store.set(siblingKey(key, CLIPS_PREFIX), clipsRecord(changed, removed));
      if (!ok) notify('The clips could not be saved just now.');
      return ok;
    },
    [key, notify]
  );
  const change = (c: Clip): void => {
    setClips((list) => list.map((x) => (x.id === c.id ? c : x)).sort(byStart));
    void saveClips([c]);
  };
  const changeEdit = (next: ClipEdit | null): void => {
    if (!clip) return;
    const c: Clip = { ...clip };
    if (next) c.edit = next;
    else delete c.edit;
    change(c);
  };
  const addClip = (): void => {
    const a = markIn ?? time;
    const b = markOut ?? time;
    const c = clipFromMarks(a, b, shownId);
    if (!c) return notify('Mark a start and an end at least a tenth of a second apart.');
    setClips((list) => [...list, c].sort(byStart));
    void saveClips([c]);
    setMarkIn(null);
    setMarkOut(null);
    setSelected(c.id);
  };
  const removeClip = (c: Clip): void => {
    setClips((list) => list.filter((x) => x.id !== c.id));
    if (selected === c.id) setSelected(null);
    void saveClips([], [c.id]);
  };

  /* ---------- cutting ---------- */
  const place: ClipPlace = prefs.clipPlace;
  const cut = async (c: Clip): Promise<boolean> => {
    const main = mainVideo ? { path: mainVideo.path, rotation: Number(entry?.rotation) || 0 } : null;
    const spec = cutSpec(c, angles, main);
    const fail = (msg: string): false => {
      setFailed((f) => ({ ...f, [c.id]: msg }));
      return false;
    };
    if (!spec) return fail('This clip’s video is not a file on this computer.');
    /* the main video of a YouTube segment is the whole video: shift into it */
    const shift = clipAngle(c, angles) ? 0 : (entry?.segment?.start ?? 0);
    const a = clipAngle(c, angles);
    const file = a ? angleFiles[a.id] : mainVideo;
    if (!file) return fail('This clip’s video was not found on this computer.');
    if (place === 'folder' && !prefs.clipFolder) return fail('Choose a folder for clips first.');
    setFailed((f) => {
      const { [c.id]: _gone, ...rest } = f;
      return rest;
    });
    setBusy(c.id);
    const r = await window.matNotes.editor.cut({
      id: c.id,
      vaultId,
      sessionName: entry ? entryName(entry) : 'Session',
      src: file.path,
      start: spec.start + shift,
      end: spec.end + shift,
      name: c.name,
      rotation: spec.rotation,
      edit: normaliseEdit(c.edit),
      place,
      folder: prefs.clipFolder
    });
    setBusy(null);
    if (!r.ok) return r.error.code === 'cancelled' ? false : fail(r.error.message);
    setSaved((list) => [{ id: c.id, path: r.path, embed: r.embed }, ...list.filter((x) => x.id !== c.id)]);
    return true;
  };
  const cutAll = async (): Promise<void> => {
    cancelAll.current = false;
    let n = 0;
    for (const c of clips) {
      if (cancelAll.current) break;
      if (await cut(c)) n++;
    }
    notify(n === 1 ? '1 clip saved.' : n + ' clips saved.');
  };
  const cancel = (): void => {
    cancelAll.current = true;
    void window.matNotes.editor.cancelCut();
  };
  const pickFolder = async (): Promise<void> => {
    const dir = await window.matNotes.editor.pickFolder('Choose a folder for clips');
    if (dir) await setPrefs({ clipFolder: dir, clipPlace: 'folder' });
  };

  /* ---------- opening a video already on this computer ---------- */
  const openVideoFile = async (): Promise<void> => {
    const file = await window.matNotes.video.open();
    if (file) await useSessions.getState().openVideo(file);
  };
  /* a YouTube session whose video was downloaded some other way */
  const findLocalCopy = async (): Promise<void> => {
    if (!key) return;
    const file = await window.matNotes.video.open();
    if (file) await setLocalCopy(key, file.path);
  };

  /* ---------- keys: I and O mark, space plays ---------- */
  useEffect(() => {
    if (!props.active) return;
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (isKey(e, 'clipper.in')) setMarkIn(round(time));
      else if (isKey(e, 'clipper.out')) setMarkOut(round(time));
      else if (isKey(e, 'clipper.play')) {
        e.preventDefault();
        togglePlay();
      } else return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- no session, or nothing to cut from ---------- */
  if (!entry) {
    return (
      <div className={styles.empty} data-testid="clips-none">
        <h3>Cut clips from a video</h3>
        <p>Pick a video in Clips, or open one from this computer, then mark where each clip starts and ends and save the clips as videos to share.</p>
        <div className={styles.row}>
          <button type="button" className="primary" onClick={() => showSubTab('editor', 'clips')} data-testid="clipper-to-clips">
            Choose a video…
          </button>
          <button type="button" onClick={() => void openVideoFile()} data-testid="clips-open-file">
            Open a video file…
          </button>
        </div>
      </div>
    );
  }
  if (!mainVideo && entry.kind === 'youtube') {
    return (
      <div className={styles.empty} data-testid="clips-youtube">
        <h3>{entryName(entry)}</h3>
        <p>This session’s video is on YouTube. Clips are cut from a copy on this computer: download it first, and the clips you mark here keep the session’s times.</p>
        <button
          type="button"
          className="primary"
          onClick={() => {
            hand('https://www.youtube.com/watch?v=' + (entry.videoId ?? ''));
            showSubTab('editor', 'download');
          }}
          data-testid="clips-download"
        >
          Download this video
        </button>
        <button type="button" onClick={() => void findLocalCopy()} data-testid="clips-find-copy">
          I already have it: find the file…
        </button>
        <button type="button" onClick={() => void openVideoFile()} data-testid="clips-open-file">
          Open a different video…
        </button>
      </div>
    );
  }

  const len = duration ? Math.max(0, duration - source.shift) : 0;
  const pct = (t: number): string => (len ? Math.max(0, Math.min(100, (t / len) * 100)) : 0) + '%';
  const cropRatio = ASPECTS.find((a) => a.id === aspect)?.ratio ?? null;

  return (
    <div className={styles.clipsPage} data-testid="clips-page">
      <div className={styles.left}>
        <div className={styles.toolbar}>
          <strong className={styles.title} title={entryName(entry)}>
            {entryName(entry)}
          </strong>
          {sources.length > 1 && !clip && (
            <label className={styles.inline}>
              Camera
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} data-testid="editor-angle">
                {sources.map((s) => (
                  <option key={s.id} value={s.id} disabled={!s.video}>
                    {s.label + (s.video ? '' : ' (not on this computer)')}
                  </option>
                ))}
              </select>
            </label>
          )}
          {clip && <span className={styles.dim}>Showing “{clip.name}” from {source.label}</span>}
          <button type="button" className={styles.push} onClick={() => void openVideoFile()} data-testid="editor-open-file">
            Open a video…
          </button>
        </div>

        <div className={styles.stage} ref={setStageEl} data-testid="editor-stage">
          <video ref={bindVideo} className={styles.video} style={videoStyle} playsInline preload="metadata" data-testid="editor-video" />
          {!source.video && (
            <div className={styles.missing}>
              <p>{source.id === MAIN ? 'The session’s video isn’t on this computer.' : 'This angle’s video isn’t on this computer.'}</p>
              {source.id === MAIN && entry.kind === 'file' && (
                <button type="button" onClick={() => void useSessions.getState().relocate(entry, { stay: true })} data-testid="editor-find-video">
                  Find the video…
                </button>
              )}
            </div>
          )}
          {clip && edit?.crop && natural && (
            <CropBox
              frame={frame}
              crop={edit.crop}
              ratio={cropRatio}
              picture={oriented}
              readOnly={!writable}
              onChange={(c) => changeEdit(withCrop(clip.edit, c))}
            />
          )}
        </div>

        <div className={styles.transport}>
          <button type="button" onClick={togglePlay} disabled={!source.video} data-testid="editor-play">
            {playing ? 'Pause' : 'Play'}
          </button>
          <span className={styles.time} data-testid="editor-time">
            {clock(time)} / {clock(len)}
          </span>
          <div
            className={styles.scrub}
            onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const go = (x: number): void => seek(Math.max(0, Math.min(1, (x - r.left) / r.width)) * len);
              go(e.clientX);
              const move = (m: PointerEvent): void => go(m.clientX);
              const up = (): void => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
            data-testid="editor-scrub"
          >
            {clips.map((c) => (
              <span key={c.id} className={`${styles.span} ${c.id === selected ? styles.spanOn : ''}`} style={{ left: pct(c.start), width: `calc(${pct(c.end)} - ${pct(c.start)})` }} />
            ))}
            {markIn !== null && <span className={styles.mark} style={{ left: pct(markIn) }} />}
            {markOut !== null && <span className={styles.mark} style={{ left: pct(markOut) }} />}
            <span className={styles.head} style={{ left: pct(time) }} />
          </div>
        </div>

        <div className={styles.marks}>
          <button type="button" onClick={() => setMarkIn(round(time))} disabled={!source.video} title="I" data-testid="editor-mark-in">
            Mark start
          </button>
          <span className={styles.dim} data-testid="editor-marks">
            {markIn === null ? '–' : clock(markIn)} → {markOut === null ? '–' : clock(markOut)}
          </span>
          <button type="button" onClick={() => setMarkOut(round(time))} disabled={!source.video} title="O" data-testid="editor-mark-out">
            Mark end
          </button>
          <button type="button" className="primary" onClick={addClip} disabled={!writable || !source.video || markIn === null || markOut === null} data-testid="editor-add-clip">
            Add clip
          </button>
          {!writable && <span className={styles.dim}>This session is read-only for you: its clips can be saved but not changed.</span>}
        </div>

        {clip && (
          <section className={styles.panel} data-testid="editor-panel">
            <header className={styles.panelHead}>
              <strong>Edit “{clip.name}”</strong>
              <span className={styles.dim}>{summaryOf(clip.edit).join(' · ') || 'As filmed'}</span>
              <button type="button" onClick={() => setSelected(null)} data-testid="editor-panel-close">
                Done
              </button>
            </header>
            <div className={styles.row}>
              <span className={styles.label}>Ends</span>
              <button type="button" disabled={!writable} onClick={() => change(trimClip(clip, 'start', time))} data-testid="clip-start-here">
                Start here
              </button>
              <button type="button" disabled={!writable} onClick={() => change(trimClip(clip, 'end', time))} data-testid="clip-end-here">
                End here
              </button>
              <span className={styles.dim}>
                {clock(clip.start)} – {clock(clip.end)}
              </span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>Picture</span>
              {(
                [
                  ['left', 'Turn left'],
                  ['right', 'Turn right'],
                  ['mirror', 'Mirror'],
                  ['flip', 'Flip']
                ] as [Turn, string][]
              ).map(([what, label]) => (
                <button key={what} type="button" disabled={!writable} onClick={() => changeEdit(act(clip.edit, what))} data-testid={`edit-${what}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className={styles.row}>
              <span className={styles.label}>Crop</span>
              <select
                value={edit?.crop ? aspect : 'none'}
                disabled={!writable}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id === 'none') return changeEdit(withCrop(clip.edit, null));
                  setAspect(id);
                  const r = ASPECTS.find((a) => a.id === id)?.ratio;
                  const box: Crop = r ? boxForRatio(r, oriented.w, oriented.h) : (edit?.crop ?? { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
                  changeEdit(withCrop(clip.edit, box));
                }}
                data-testid="edit-crop"
              >
                <option value="none">No crop</option>
                {ASPECTS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
              {edit?.crop && <span className={styles.dim}>Drag the box to move it, its corners to size it.</span>}
            </div>
            <div className={styles.row}>
              <span className={styles.label}>Speed</span>
              <select value={String(edit?.speed ?? 1)} disabled={!writable} onChange={(e) => changeEdit(withSpeed(clip.edit, Number(e.target.value)))} data-testid="edit-speed">
                {SPEEDS.map((s) => (
                  <option key={s} value={String(s)}>
                    {s === 1 ? 'As filmed' : speedText(s)}
                  </option>
                ))}
              </select>
              <label className={styles.inline}>
                <input type="checkbox" checked={!!edit?.mute} disabled={!writable} onChange={(e) => changeEdit(withMute(clip.edit, e.target.checked))} data-testid="edit-mute" />
                No sound
              </label>
              <span className={styles.grow} />
              <button type="button" disabled={!writable || !edit} onClick={() => changeEdit(null)} data-testid="edit-reset">
                Undo all edits
              </button>
            </div>
          </section>
        )}
      </div>

      <aside className={styles.side}>
        <div className={styles.sideHead}>
          <h3>Clips</h3>
          <span className={styles.dim}>{clips.length}</span>
        </div>
        {!clips.length && <p className={styles.dim}>Play to a moment and press Mark start (I), then Mark end (O), then Add clip.</p>}
        <ul className={styles.clipList}>
          {clips.map((c) => {
            const a = clipAngle(c, angles);
            const p = progress[c.id];
            const done = saved.find((x) => x.id === c.id);
            return (
              <li key={c.id} className={`${styles.clipRow} ${c.id === selected ? styles.clipOn : ''}`} data-testid="clip-row" data-id={c.id}>
                <input
                  type="text"
                  className={styles.clipName}
                  defaultValue={c.name}
                  key={c.name}
                  disabled={!writable}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== c.name) change({ ...c, name });
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  data-testid="clip-name"
                />
                <div className={styles.dim} data-testid="clip-times">
                  {clock(c.start)} – {clock(c.end)} · {fmtLen(c.end - c.start)}
                  {a ? ' · ' + a.label : ''}
                  {summaryOf(c.edit).length ? ' · ' + summaryOf(c.edit).join(', ') : ''}
                </div>
                <div className={styles.clipButtons}>
                  <button type="button" onClick={() => playClip(c)} data-testid="clip-play">
                    Play
                  </button>
                  <button type="button" onClick={() => setSelected(c.id === selected ? null : c.id)} data-testid="clip-edit">
                    Edit
                  </button>
                  <button type="button" onClick={() => void cut(c)} disabled={!!busy} data-testid="clip-save">
                    Save video
                  </button>
                  <button type="button" className="danger" onClick={() => removeClip(c)} disabled={!writable || busy === c.id} data-testid="clip-remove">
                    Remove
                  </button>
                </div>
                {busy === c.id && (
                  <div className={styles.bar} data-testid="clip-progress">
                    <span style={{ width: (p?.percent ?? 0) + '%' }} />
                  </div>
                )}
                {failed[c.id] && (
                  <p className={styles.error} data-testid="clip-error">
                    {failed[c.id]}
                  </p>
                )}
                {done && busy !== c.id && (
                  <div className={styles.done} data-testid="clip-saved">
                    <span title={done.path}>Saved: {fileName(done.path)}</span>
                    <button type="button" onClick={() => void window.matNotes.editor.reveal(done.path)} data-testid="clip-reveal">
                      Show in folder
                    </button>
                    {done.embed && (
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(done.embed!).then(() => notify('Copied. Paste it into a page.'))}
                        title={done.embed}
                        data-testid="clip-copy-embed"
                      >
                        Copy for a page
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <div className={styles.placeBox}>
          <label className={styles.inline}>
            Save clips to
            <select value={place} onChange={(e) => void setPrefs({ clipPlace: e.target.value as ClipPlace })} data-testid="editor-place">
              <option value="vault">This vault’s Clips folder</option>
              <option value="systems">Attachments, for pages</option>
              <option value="folder">A folder I choose</option>
            </select>
          </label>
          {place === 'folder' && (
            <div className={styles.row}>
              <span className={styles.dim} title={prefs.clipFolder} data-testid="editor-folder">
                {prefs.clipFolder || 'No folder chosen'}
              </span>
              <button type="button" onClick={() => void pickFolder()} data-testid="editor-pick-folder">
                Choose…
              </button>
            </div>
          )}
          <div className={styles.row}>
            <button type="button" className="primary" onClick={() => void cutAll()} disabled={!!busy || !clips.length} data-testid="editor-save-all">
              Save all clips
            </button>
            {busy && (
              <button type="button" onClick={cancel} data-testid="editor-cancel">
                Cancel
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

const round = (t: number): number => Math.round(t * 1000) / 1000;

/* The crop box over the picture: drag inside to move it, a corner to size it. */
function CropBox(p: { frame: { w: number; h: number }; crop: Crop; ratio: number | null; picture: { w: number; h: number }; readOnly: boolean; onChange: (c: Crop) => void }) {
  const [live, setLive] = useState<Crop | null>(null);
  const box = live ?? p.crop;
  const start = (e: React.PointerEvent, handle: string): void => {
    if (p.readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const frameEl = (e.currentTarget as HTMLElement).closest('[data-crop-frame]') as HTMLElement;
    const r = frameEl.getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const was = box;
    let now = was;
    const move = (m: PointerEvent): void => {
      if (handle === 'move') now = moveBox(was, (m.clientX - x0) / r.width, (m.clientY - y0) / r.height);
      else now = resizeBox(was, handle, (m.clientX - r.left) / r.width, (m.clientY - r.top) / r.height, p.ratio, p.picture.w, p.picture.h);
      setLive(now);
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      if (now !== was) p.onChange(now);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const pc = (v: number): string => v * 100 + '%';
  return (
    <div className={styles.cropFrame} style={{ width: p.frame.w, height: p.frame.h }} data-crop-frame data-testid="crop-frame">
      <div className={styles.cropBox} style={{ left: pc(box.x), top: pc(box.y), width: pc(box.w), height: pc(box.h) }} onPointerDown={(e) => start(e, 'move')} data-testid="crop-box">
        {['nw', 'ne', 'sw', 'se'].map((h) => (
          <span key={h} className={`${styles.handle} ${styles[h]}`} onPointerDown={(e) => start(e, h)} data-testid={`crop-${h}`} />
        ))}
      </div>
    </div>
  );
}

/* ====================================================================================
 * Download: a YouTube video, kept on this computer to cut clips from.
 * ==================================================================================== */
export function DownloadPage(props: { active: boolean }) {
  const prefs = useApp((s) => s.prefs);
  const setPrefs = useApp((s) => s.setPrefs);
  const vaults = useApp((s) => s.vaults);
  const showSubTab = useApp((s) => s.showSubTab);
  const current = useSessions((s) => s.current);
  const newFromVideo = useSessions((s) => s.newFromVideo);
  const setLocalCopy = useSessions((s) => s.setLocalCopy);
  const handoff = useEditorHandoff((s) => s.seq);
  const progress = useProgress('download');

  const [status, setStatus] = useState<ToolStatus | null>(null);
  const [link, setLink] = useState('');
  const [info, setInfo] = useState<ProbeInfo | null>(null);
  const [height, setHeight] = useState(1080);
  const [phase, setPhase] = useState<'idle' | 'looking' | 'downloading' | 'done'>('idle');
  const [error, setError] = useState('');
  const [file, setFile] = useState<VideoFile | null>(null);
  const [defaultDir, setDefaultDir] = useState('');
  const [updating, setUpdating] = useState('');
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    if (!props.active) return;
    void window.matNotes.editor.status().then(setStatus);
    void window.matNotes.editor.defaultDownloadDir().then(setDefaultDir);
  }, [props.active]);

  /* a link handed over from the Clips page */
  useEffect(() => {
    const l = useEditorHandoff.getState().link;
    if (!l) return;
    /* a download already going keeps its card; the new link waits in the box */
    if (phaseRef.current === 'downloading') return setLink(l);
    setLink(l);
    setInfo(null);
    setFile(null);
    setError('');
    setPhase('idle');
  }, [handoff]);

  const dir = prefs.downloadDir || defaultDir;
  const look = async (): Promise<void> => {
    setError('');
    setInfo(null);
    setFile(null);
    setPhase('looking');
    const r = await window.matNotes.editor.probe(link);
    setPhase('idle');
    if (!r.ok) return setError(r.error.message);
    setInfo(r.info);
    setHeight(r.info.heights.find((h) => h <= 1080) ? Math.min(1080, Math.max(...r.info.heights.filter((h) => h <= 1080))) : 1080);
  };
  const start = async (): Promise<void> => {
    if (!info) return;
    setError('');
    setPhase('downloading');
    /* the video that was looked up, whatever the box holds by now */
    const r = await window.matNotes.editor.download('https://www.youtube.com/watch?v=' + info.id, height, prefs.downloadDir, info.bytes[height] ?? 0);
    if (!r.ok) {
      setPhase('idle');
      if (r.error.code !== 'cancelled') setError(r.error.message);
      return;
    }
    setFile(r.video);
    setPhase('done');
  };
  const p = info ? progress[info.id] : undefined;
  const sameSession = current?.entry.kind === 'youtube' && info && current.entry.videoId === info.id;
  const vault = vaults.find((v) => v.isDefault && v.writable) ?? vaults.find((v) => v.writable);
  const heights = [1080, 720, 480].filter((h) => !info?.heights.length || info.heights.some((x) => x <= h));

  return (
    <div className={styles.downloadPage} data-testid="download-page">
      <h3>Download a YouTube video</h3>
      <p className={styles.dim}>Download only videos that are yours, or that you have permission to keep. Clips are then cut from the copy on this computer.</p>
      {status && !status.ready && (
        <p className={styles.error} data-testid="download-tools">
          The video tools aren’t in this copy of Mat Notes, so videos can’t be downloaded or cut. Reinstalling should fix it.
        </p>
      )}
      <div className={styles.row}>
        <input
          type="text"
          className={styles.link}
          placeholder="https://www.youtube.com/watch?v=…"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            /* a new link needs its own look-up before it can be downloaded */
            if (phase !== 'downloading') {
              setInfo(null);
              setFile(null);
            }
          }}
          onKeyDown={(e) => e.key === 'Enter' && link.trim() && void look()}
          data-testid="download-link"
        />
        <button type="button" onClick={() => void look()} disabled={!link.trim() || phase === 'looking' || phase === 'downloading'} data-testid="download-probe">
          {phase === 'looking' ? 'Looking…' : 'Look up'}
        </button>
      </div>
      {error && (
        <p className={styles.error} data-testid="download-error">
          {error}
        </p>
      )}
      {info && (
        <section className={styles.card} data-testid="download-info">
          <strong>{info.title}</strong>
          <span className={styles.dim}>
            {info.channel}
            {info.duration ? ' · ' + clock(info.duration) : ''}
          </span>
          <div className={styles.row}>
            <label className={styles.inline}>
              Quality
              <select value={height} onChange={(e) => setHeight(Number(e.target.value))} disabled={phase === 'downloading'} data-testid="download-quality">
                {heights.map((h) => (
                  <option key={h} value={h}>
                    {h}p{info.bytes[h] ? ' · about ' + fmtBytes(info.bytes[h]!) : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={styles.row}>
            <span className={styles.dim} title={dir} data-testid="download-folder">
              Into {dir || '…'}
            </span>
            <button
              type="button"
              disabled={phase === 'downloading'}
              onClick={async () => {
                const d = await window.matNotes.editor.pickFolder('Choose where downloads go');
                if (d) await setPrefs({ downloadDir: d });
              }}
              data-testid="download-pick"
            >
              Change…
            </button>
          </div>
          <div className={styles.row}>
            <button type="button" className="primary" onClick={() => void start()} disabled={phase === 'downloading' || !status?.ready} data-testid="download-start">
              Download
            </button>
            {phase === 'downloading' && (
              <>
                <div className={`${styles.bar} ${styles.grow}`} data-testid="download-progress">
                  <span style={{ width: (p?.percent ?? 0) + '%' }} />
                </div>
                <span className={styles.dim}>{p?.phase === 'merging' ? 'Joining picture and sound…' : p?.percent != null ? Math.round(p.percent) + '%' : 'Starting…'}</span>
                <button type="button" onClick={() => void window.matNotes.editor.cancelDownload()} data-testid="download-cancel">
                  Cancel
                </button>
              </>
            )}
          </div>
        </section>
      )}
      {file && phase === 'done' && (
        <section className={styles.card} data-testid="download-done">
          <strong>Saved: {file.name}</strong>
          <div className={styles.row}>
            {sameSession && (
              <button
                type="button"
                className="primary"
                onClick={async () => {
                  await setLocalCopy(current!.entry.key, file.path);
                  showSubTab('editor', 'clipper');
                }}
                data-testid="download-use-copy"
              >
                Cut clips from it for this session
              </button>
            )}
            <button
              type="button"
              className={sameSession ? '' : 'primary'}
              disabled={!vault}
              onClick={() => vault && void newFromVideo(file, { vaultId: vault.id, folder: '', name: info?.title ?? '' })}
              data-testid="download-open-session"
            >
              Open as a new session
            </button>
            <button type="button" onClick={() => void window.matNotes.editor.reveal(file.path)} data-testid="download-reveal">
              Show in folder
            </button>
          </div>
        </section>
      )}
      <footer className={styles.footer}>
        <span className={styles.dim} data-testid="download-version">
          {status?.ytdlp ? 'Downloader ' + (status.ytdlp.version || 'not working') + (status.ytdlp.updated ? ' (updated)' : '') : ''}
        </span>
        <button
          type="button"
          disabled={!!updating && updating !== 'done'}
          onClick={async () => {
            setUpdating('…');
            const r = await window.matNotes.editor.updateDownloader();
            setStatus(r.status);
            setUpdating('done');
            setError(r.ok ? '' : r.message);
          }}
          data-testid="download-update"
        >
          {updating === '…' ? 'Updating…' : 'Update downloader'}
        </button>
      </footer>
    </div>
  );
}
