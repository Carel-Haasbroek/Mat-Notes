import { isKey } from '@shared/help';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  PEN_COLOURS,
  PEN_SIZES,
  RATES,
  TRASH_PREFIX,
  addToTrash,
  authorOf,
  byTime,
  commentsOf,
  makeNote,
  nextNoteAfter,
  noteAt,
  noteLines,
  parseNotes,
  parseTrash,
  stopAt,
  triggeredNotes,
  withComment,
  withoutComment,
  hasTag,
  tagCounts,
  tagsOf,
  withTag,
  withoutTag,
  type Note,
  type Shape,
  type TrashRow
} from '@shared/notes';
import { ANGLES_PREFIX, MAIN, anglesRecord, drawnOn, fmtOffset, newAngleId, nextLabel, noteAngle, offsetFromMarks, parseAngles, round3, type Angle } from '@shared/angles';
import { SUMMARY_PREFIX, safeFileName } from '@shared/backup';
import { HOLD_MAX, HOLD_MIN, clampHold } from '@shared/prefs';
import { entryName, fmt, parseYouTube, relTime, siblingKey, vaultOfEntry } from '@shared/sessions';
import { canvasSize, drawShape, paintNote, pointAt, shapesThumb } from '../review/draw';
import { clipSource, createFileSource, createYouTubeSource, type Player } from '../review/player';
import { createSynced, type SyncedPlayer } from '../review/synced';
import { AnglesPanel, AngleTiles, type TileInfo } from './AnglesPanel';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { Confirm, Dialog } from './Dialog';
import { LinkedText } from './LinkedText';
import styles from './Review.module.css';

const READ_ONLY = 'Read-only — this vault or folder cannot be written to';
type Tool = 'pen' | 'arrow' | 'rect';

/* What the page keeps between renders without redrawing: the player's own clock,
   timers and the drawing in progress. */
interface Live {
  player: SyncedPlayer | null;
  /** angle id -> the source it was opened from, so a located file is reopened */
  added: Map<string, string>;
  key: string;
  lastSync: number;
  overlayKey: string | null;
  overlayTimer: ReturnType<typeof setTimeout> | null;
  overlayRemaining: number;
  overlayEndsAt: number;
  reviewing: boolean;
  playTarget: number | null;
  drawing: boolean;
  capturedTime: number;
  hasFrame: boolean;
  shapes: Shape[];
  active: Shape | null;
  hudTimer: ReturnType<typeof setTimeout> | null;
}

/*
 * The Review sub-tab: the open session's video with its notes. Pause, draw on the frame
 * and save a note; the drawing comes back over playback for the hold time and the
 * thread shows in the strip under the video. Ported from Video Notes' review view.
 */
export function ReviewPage(props: { active: boolean }) {
  const current = useSessions((s) => s.current);
  const prefs = useApp((s) => s.prefs);
  const setPlayerPrefs = useApp((s) => s.setPlayerPrefs);
  const notify = useApp((s) => s.notify);
  const showSubTab = useApp((s) => s.showSubTab);

  const wrapRef = useRef<HTMLDivElement>(null);
  const rotorRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ytRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const frameBuf = useRef<HTMLCanvasElement | null>(null);
  const live = useRef<Live>({
    added: new Map(),
    player: null,
    key: '',
    lastSync: 0,
    overlayKey: null,
    overlayTimer: null,
    overlayRemaining: 0,
    overlayEndsAt: 0,
    reviewing: false,
    playTarget: null,
    drawing: false,
    capturedTime: 0,
    hasFrame: false,
    shapes: [],
    active: null,
    hudTimer: null
  });

  const [notes, setNotes] = useState<Note[]>([]);
  const notesRef = useRef<Note[]>([]);
  const [writable, setWritable] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [rate, setRate] = useState<number>(1);
  const [rotation, setRotation] = useState(0);
  const rotationRef = useRef(0);
  const [drawing, setDrawing] = useState(false);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(PEN_COLOURS[0]!.color);
  const [size, setSize] = useState(PEN_SIZES[0]!.size);
  const [noteText, setNoteText] = useState('');
  const [drawHint, setDrawHint] = useState('');
  const [panelNoteId, setPanelNoteId] = useState<string | null>(null);
  const [idle, setIdle] = useState(false);
  const [lightbox, setLightbox] = useState<Note | null>(null);
  /* the notes list shows only notes with this tag; '' shows them all */
  const [tagFilter, setTagFilter] = useState('');
  const [ask, setAsk] = useState<{ title: string; message: string; yes: string; run: () => void } | null>(null);
  const [trash, setTrash] = useState<TrashRow[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  /* a revealed note opens the strip, even if it was collapsed; that is not saved */
  const [stripOpen, setStripOpen] = useState(prefs.notePanelOpen);
  /* camera angles */
  const [angles, setAngles] = useState<Angle[]>([]);
  const anglesRef = useRef<Angle[]>([]);
  const [lead, setLeadState] = useState<string>(MAIN);
  const leadRef = useRef<string>(MAIN);
  const [layout, setLayoutState] = useState<'lead' | 'side'>('lead');
  const layoutRef = useRef<'lead' | 'side'>('lead');
  const [second, setSecondState] = useState<string>('');
  const secondRef = useRef('');
  const [lining, setLining] = useState(false);
  const [anglesOpen, setAnglesOpen] = useState(false);
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const [, setAngleTick] = useState(0);
  const areaRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const slotEls = useRef(new Map<string, HTMLDivElement>());
  const tileEls = useRef(new Map<string, HTMLDivElement>());
  const setLeadId = (id: string) => {
    leadRef.current = id;
    setLeadState(id);
  };
  const setSecond = (id: string) => {
    secondRef.current = id;
    setSecondState(id);
  };
  /* each angle turns on its own; the main video's turn is kept on the session */
  const rotOf = (id: string): number => (id === MAIN ? rotationRef.current : (anglesRef.current.find((a) => a.id === id)?.rotation ?? 0));
  const rotNow = (): number => rotOf(leadRef.current);

  /* the latest values, for callbacks the player holds on to */
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const toolRef = useRef({ tool, color, size });
  toolRef.current = { tool, color, size };

  const key = current?.entry.key ?? '';
  /* the vault this session's notes are in: [[Page]] links look there first */
  const sessionVault = current ? vaultOfEntry(current.entry, useApp.getState().vaults[0]?.id ?? '') : '';
  const youtubeId = current?.entry.kind === 'youtube' ? (current.entry.videoId ?? '') : '';
  const segStart = current?.entry.segment?.start ?? 0;
  const segEnd = current?.entry.segment?.end ?? 0;
  const fileUrl = current?.video?.url ?? '';
  const trashKey = key ? siblingKey(key, TRASH_PREFIX) : '';
  const legacy = prefs.legacyAuthor;

  /* ---------- the canvas: off, replaying notes, or drawing ---------- */
  const setCanvasMode = (mode: 'off' | 'review' | 'draw') => {
    if (canvasRef.current) canvasRef.current.dataset.mode = mode;
  };

  const clearHideTimer = () => {
    const l = live.current;
    if (l.overlayTimer) clearTimeout(l.overlayTimer);
    l.overlayTimer = null;
  };

  const hideOverlay = useCallback(() => {
    live.current.reviewing = false;
    live.current.overlayKey = '';
    if (!live.current.drawing) setCanvasMode('off');
  }, []);

  /* The hold counts down in wall-clock time and is frozen while paused, so a note you
     jump to stays up for as long as you look at it. */
  const startHide = useCallback(
    (ms: number) => {
      const l = live.current;
      clearHideTimer();
      l.overlayRemaining = ms;
      if (!l.player || l.player.isPaused()) return;
      l.overlayEndsAt = Date.now() + ms;
      l.overlayTimer = setTimeout(() => {
        l.overlayTimer = null;
        l.overlayRemaining = 0;
        hideOverlay();
      }, ms);
    },
    [hideOverlay]
  );

  /* the strip under the video: the latest note at or before the playhead */
  const syncNotePanel = useCallback((t: number) => {
    if (live.current.drawing) return;
    const n = noteAt(notesRef.current, t);
    setPanelNoteId(n ? n.id : null);
  }, []);

  const syncOverlay = useCallback(
    (t: number, isSeek = false): void => {
      const l = live.current;
      const prev = l.lastSync;
      l.lastSync = t;
      syncNotePanel(t);
      if (l.drawing) return;
      const reached = triggeredNotes(notesRef.current, t, prev, isSeek, prefsRef.current.overlayHold);
      /* a drawing shows on the angle it was drawn on */
      const ids = new Set(anglesRef.current.map((a) => a.id));
      const shown = reached.filter((n) => drawnOn(n, leadRef.current, ids));
      if (!shown.length) return; /* the timer does the hiding */
      const k = shown.map((n) => n.id).join(',');
      if (k === l.overlayKey && l.overlayTimer) return;
      l.overlayKey = k;
      const c = canvasRef.current;
      if (!c) return;
      const sz = canvasSize(l.player?.getAspect() ?? null, rotNow());
      c.width = sz.w;
      c.height = sz.h;
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, c.width, c.height);
      /* a picture still loading draws itself once it arrives */
      const again = () => {
        l.overlayKey = null;
        syncOverlay(l.player?.getTime() ?? 0, true);
      };
      const cs = getComputedStyle(document.documentElement);
      const col = { field: cs.getPropertyValue('--field').trim() || '#191429', accent: cs.getPropertyValue('--accent').trim() || '#e8689f' };
      shown.forEach((n) => paintNote(g, n, again, col));
      setCanvasMode('review');
      l.reviewing = true;
      startHide(prefsRef.current.overlayHold * 1000);
    },
    [startHide, syncNotePanel]
  );

  /* Escape clears what is on screen; the next note reached shows normally. */
  const muteOverlay = () => {
    if (!live.current.reviewing) return;
    clearHideTimer();
    live.current.overlayRemaining = 0;
    hideOverlay();
  };

  /* ---------- placing the angles ---------- */
  /* Every video lives in one layer and is lined up with an empty box: the large view,
     the side view or its tile. Moving a picture is only ever a change of position, so
     a YouTube player is never torn down and reloaded by a swap. */
  const layoutAngles = useCallback(() => {
    const area = areaRef.current;
    if (!area) return;
    const ar = area.getBoundingClientRect();
    const known = new Set([MAIN, ...anglesRef.current.map((a) => a.id)]);
    const side = sideRef.current;
    if (side) {
      const sp = live.current.player;
      const a = sp?.angle(secondRef.current)?.getAspect();
      const deg = rotOf(secondRef.current);
      const r = a?.w && a.h ? a.w / a.h : 16 / 9;
      side.style.setProperty('--ar', String(deg === 90 || deg === 270 ? 1 / r : r));
    }
    for (const [id, box] of slotEls.current) {
      if (!known.has(id)) continue;
      const target = id === leadRef.current ? wrapRef.current : layoutRef.current === 'side' && id === secondRef.current ? sideRef.current : tileEls.current.get(id);
      if (!target || !target.isConnected || target.offsetParent === null) {
        box.style.display = 'none';
        continue;
      }
      const r = target.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = r.left - ar.left + 'px';
      box.style.top = r.top - ar.top + 'px';
      box.style.width = r.width + 'px';
      box.style.height = r.height + 'px';
      box.dataset.big = String(id === leadRef.current);
      const spin = box.querySelector<HTMLElement>('[data-spin]');
      if (!spin) continue;
      const deg = rotOf(id);
      const quarter = deg === 90 || deg === 270;
      spin.style.width = (quarter ? r.height : r.width) + 'px';
      spin.style.height = (quarter ? r.width : r.height) + 'px';
      spin.style.setProperty('--rot', deg + 'deg');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- sizing and turning the picture ---------- */
  const applyRotation = useCallback(() => {
    const wrap = wrapRef.current;
    const rotor = rotorRef.current;
    if (!wrap || !rotor) return;
    const a = live.current.player?.getAspect();
    const ar = a?.w && a.h ? a.w / a.h : 16 / 9;
    const deg = rotNow();
    const quarter = deg === 90 || deg === 270;
    wrap.style.setProperty('--ar', String(quarter ? 1 / ar : ar));
    rotor.style.setProperty('--rot', deg + 'deg');
    /* a turned box cannot be made to fill by scaling, so it is sized with sides swapped */
    const r = wrap.getBoundingClientRect();
    if (r.width && r.height) {
      rotor.style.width = (quarter ? r.height : r.width) + 'px';
      rotor.style.height = (quarter ? r.width : r.height) + 'px';
    }
    layoutAngles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutAngles]);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => applyRotation());
    ro.observe(wrap);
    if (areaRef.current) ro.observe(areaRef.current);
    return () => ro.disconnect();
  }, [applyRotation, key]);

  /* the boxes move with every layout change; placing six boxes is cheap */
  useLayoutEffect(() => {
    layoutAngles();
  });

  /* ---------- the controls fade when the pointer rests during playback ---------- */
  const showHud = useCallback(() => {
    setIdle(false);
    if (live.current.hudTimer) clearTimeout(live.current.hudTimer);
    live.current.hudTimer = null;
  }, []);
  const idleSoon = useCallback(() => {
    showHud();
    live.current.hudTimer = setTimeout(() => {
      live.current.hudTimer = null;
      const p = live.current.player;
      if (p && !live.current.drawing && !p.isPaused()) setIdle(true);
    }, 2000);
  }, [showHud]);

  /* ---------- opening the session's video ---------- */
  useEffect(() => {
    const l = live.current;
    l.player?.destroy();
    l.player = null;
    l.added.clear();
    l.key = key;
    anglesRef.current = [];
    setAngles([]);
    setLeadId(MAIN);
    setSecond('');
    setLining(false);
    setMissing({});
    clearHideTimer();
    l.overlayRemaining = 0;
    l.lastSync = 0;
    l.overlayKey = null;
    l.playTarget = null;
    l.drawing = false;
    setDrawing(false);
    hideOverlay();
    setReady(false);
    setPlaying(false);
    setTime(0);
    setDuration(0);
    setRate(1);
    setPanelNoteId(null);
    setNotes([]);
    notesRef.current = [];
    useSessions.getState().setNotes(key, []);
    setTrash([]);
    setWritable(true);
    const video = videoRef.current;
    const holder = ytRef.current;
    if (!key || !video || !holder) return;

    let raw: Player;
    if (youtubeId) {
      video.style.display = 'none';
      holder.style.display = 'block';
      raw = segEnd > segStart ? clipSource(createYouTubeSource(holder, youtubeId, segStart, segEnd), segStart, segEnd) : createYouTubeSource(holder, youtubeId);
    } else if (fileUrl) {
      holder.style.display = 'none';
      video.style.display = 'block';
      raw = createFileSource(video, fileUrl);
    } else {
      return;
    }
    /* the main video, with any angles added once it is ready */
    const p = createSynced(raw);
    l.player = p;
    p.onAngles = () => {
      if (live.current.player === p) setAngleTick((n) => n + 1);
    };
    p.setVolume(prefsRef.current.volume);
    p.setMuted(prefsRef.current.muted);

    p.onReady = () => {
      if (live.current.player !== p) return;
      applyRotation();
      p.setRate(1);
      setDuration(p.getDuration());
      setReady(true);
      const title = p.getTitle();
      if (title) void useSessions.getState().retitle(key, title);
    };
    p.onTick = (t) => {
      if (live.current.player !== p) return;
      setTime(t);
      const d = p.getDuration();
      setDuration((was) => (d && Math.abs(was - d) > 0.5 ? d : was));
      const prev = live.current.lastSync;
      syncOverlay(t);
      /* pause at notes and play to next note share one stop: back to the note's exact
         moment, the frame its drawing was made on */
      if (live.current.drawing) return;
      const target = stopAt(notesRef.current, prev, t, prefsRef.current.autoPause, live.current.playTarget);
      if (target === null) return;
      live.current.playTarget = null;
      p.pause();
      p.setTime(target);
      live.current.lastSync = target; /* or the next tick stops on the same note forever */
      setTime(target);
      syncOverlay(target, true);
    };
    p.onPlayState = (isPlaying) => {
      if (live.current.player !== p) return;
      setPlaying(isPlaying);
      const lv = live.current;
      if (isPlaying) {
        if (lv.overlayRemaining > 0 && lv.reviewing) startHide(lv.overlayRemaining);
        idleSoon();
      } else {
        if (lv.overlayTimer) {
          lv.overlayRemaining = Math.max(0, lv.overlayEndsAt - Date.now());
          clearHideTimer();
        }
        showHud();
      }
    };
    p.onError = (msg) => notify(msg);

    let gone = false;
    void (async () => {
      const [rawNotes, rawTrash, canWrite, rawAngles] = await Promise.all([
        window.matNotes.store.get(key),
        window.matNotes.store.get(siblingKey(key, TRASH_PREFIX)),
        window.matNotes.sessions.writable(key).catch(() => true),
        window.matNotes.store.get(siblingKey(key, ANGLES_PREFIX))
      ]);
      if (gone) return;
      const found = parseAngles(rawAngles);
      anglesRef.current = found;
      setAngles(found);
      const list = parseNotes(rawNotes).sort(byTime);
      notesRef.current = list;
      setNotes(list);
      useSessions.getState().setNotes(key, list);
      setTrash(parseTrash(rawTrash));
      setWritable(canWrite !== false);
    })();
    return () => {
      gone = true;
    };
    // the player follows the video, not every change to the session's entry
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, youtubeId, fileUrl, segStart, segEnd]);

  /* ---------- angles: opened once the main video is ready ---------- */
  useEffect(() => {
    const sp = live.current.player;
    const l = live.current;
    if (!sp || !ready) return;
    const want = new Set(angles.map((a) => a.id));
    for (const id of [...l.added.keys()]) {
      if (want.has(id)) continue;
      sp.remove(id);
      l.added.delete(id);
    }
    for (const a of angles) {
      const sig = a.kind === 'file' ? 'f:' + (a.filePath ?? '') : 'y:' + (a.videoId ?? '');
      if (l.added.get(a.id) === sig) {
        sp.setOffset(a.id, a.offset);
        continue;
      }
      const spin = slotEls.current.get(a.id)?.querySelector<HTMLElement>('[data-spin]');
      if (!spin) continue;
      if (l.added.has(a.id)) sp.remove(a.id);
      l.added.set(a.id, sig);
      spin.innerHTML = '';
      if (a.kind === 'youtube') {
        const holder = document.createElement('div');
        holder.className = styles.ytFill!;
        spin.appendChild(holder);
        sp.add(a.id, createYouTubeSource(holder, a.videoId ?? ''), a.offset);
        continue;
      }
      void (async () => {
        const v = a.filePath ? await window.matNotes.video.stat(a.filePath) : null;
        if (live.current.player !== sp || l.added.get(a.id) !== sig) return;
        setMissing((m) => {
          const n = { ...m };
          if (v) delete n[a.id];
          else n[a.id] = true;
          return n;
        });
        if (!v) return;
        const video = document.createElement('video');
        video.playsInline = true;
        video.preload = 'metadata';
        video.setAttribute('data-testid', 'angle-video');
        spin.appendChild(video);
        sp.add(a.id, createFileSource(video, v.url), a.offset);
      })();
    }
  }, [angles, ready]);

  /* each session remembers its turn */
  const savedRotation = typeof current?.entry.rotation === 'number' ? current.entry.rotation : 0;
  useEffect(() => {
    rotationRef.current = savedRotation;
    setRotation(savedRotation);
    applyRotation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, applyRotation]);

  /* leaving the tool altogether */
  useEffect(
    () => () => {
      live.current.player?.destroy();
      live.current.player = null;
    },
    []
  );

  /* another tab in front: stop playing, so nothing runs unseen */
  useEffect(() => {
    if (!props.active) live.current.player?.pause();
  }, [props.active]);

  /* sound follows the preferences */
  useEffect(() => {
    live.current.player?.setVolume(prefs.volume);
    live.current.player?.setMuted(prefs.muted);
  }, [prefs.volume, prefs.muted]);

  useEffect(() => {
    if (panelNoteId) setStripOpen(true);
  }, [panelNoteId]);
  useEffect(() => setStripOpen(prefs.notePanelOpen), [prefs.notePanelOpen]);

  /* the highlighted note stays in view in the list, without scrolling the page */
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>('[data-current="true"]');
    if (!list || !row) return;
    const lr = list.getBoundingClientRect();
    const er = row.getBoundingClientRect();
    if (er.top < lr.top) list.scrollTop -= lr.top - er.top + 8;
    else if (er.bottom > lr.bottom) list.scrollTop += er.bottom - lr.bottom + 8;
  }, [panelNoteId]);

  /* ---------- saving ---------- */
  const persist = async (list: Note[]): Promise<void> => {
    const k = live.current.key;
    if (!k) return;
    notesRef.current = list;
    setNotes(list);
    useSessions.getState().setNotes(k, list);
    const ok = await window.matNotes.store.set(k, JSON.stringify(list));
    if (!ok) {
      notify('Those notes could not be saved. ' + READ_ONLY + '.');
      return;
    }
    await useSessions.getState().noted(k, list.length);
  };

  const afterChange = (t?: number) => {
    live.current.overlayKey = null;
    syncNotePanel(t ?? live.current.player?.getTime() ?? 0);
  };

  /* ---------- playback ---------- */
  const togglePlay = () => {
    const p = live.current.player;
    if (!p) return;
    if (p.isPaused()) p.play();
    else p.pause();
  };
  const skip = (by: number) => {
    const p = live.current.player;
    if (!p) return;
    const d = p.getDuration();
    const t = Math.max(0, d ? Math.min(d, p.getTime() + by) : p.getTime() + by);
    p.setTime(t);
    setTime(t);
    syncOverlay(t, true);
  };
  const jumpTo = (t: number, note?: Note) => {
    const p = live.current.player;
    if (!p) return;
    /* a note drawn on another angle brings that angle up, where it can */
    if (note && !lining && !live.current.drawing) {
      const want = noteAngle(note, new Set(anglesRef.current.map((a) => a.id)));
      if (want !== leadRef.current) {
        p.pause();
        p.setTime(t);
        makeLead(want, true);
      }
    }
    p.pause();
    p.setTime(t);
    setTime(t);
    live.current.overlayKey = null;
    syncOverlay(t, true); /* an explicit jump always shows its note */
  };
  const playToNextNote = () => {
    const p = live.current.player;
    if (!p || live.current.drawing) return;
    const next = nextNoteAfter(notesRef.current, p.getTime());
    if (next === null) return notify('No notes after this point.');
    live.current.playTarget = next;
    p.play();
  };
  const cycleRate = () => {
    const i = RATES.findIndex((r) => r === rate);
    const next = RATES[(i + 1) % RATES.length]!;
    setRate(next);
    live.current.player?.setRate(next);
  };
  const rotate = () => {
    const p = live.current.player;
    if (!p || !key) return;
    if (leadRef.current !== MAIN) {
      const id = leadRef.current;
      void saveAngles(anglesRef.current.map((a) => (a.id === id ? { ...a, rotation: ((a.rotation ?? 0) + 90) % 360 } : a)));
      applyRotation();
      live.current.overlayKey = null;
      syncOverlay(p.getTime(), true);
      return;
    }
    const deg = (rotationRef.current + 90) % 360;
    rotationRef.current = deg;
    setRotation(deg);
    applyRotation();
    void useSessions.getState().setRotation(key, deg);
    live.current.overlayKey = null;
    syncOverlay(p.getTime(), true);
  };
  const toggleMute = () => {
    const muted = !prefs.muted;
    /* unmuting from a zeroed slider needs a level to come back to */
    void setPlayerPrefs(!muted && prefs.volume === 0 ? { muted, volume: 0.5 } : { muted });
  };

  /* ---------- drawing a note ---------- */
  const redraw = () => {
    const c = canvasRef.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    if (live.current.hasFrame && frameBuf.current) g.drawImage(frameBuf.current, 0, 0);
    live.current.shapes.forEach((s) => drawShape(g, s));
    if (live.current.active) drawShape(g, live.current.active);
  };

  const enterDraw = () => {
    const l = live.current;
    const p = l.player;
    const c = canvasRef.current;
    if (!p || !c || !writable || l.drawing) return;
    clearHideTimer();
    l.overlayRemaining = 0;
    hideOverlay();
    p.pause();
    l.capturedTime = p.getTime();
    const sz = canvasSize(p.getAspect(), rotNow());
    c.width = sz.w;
    c.height = sz.h;
    frameBuf.current ??= document.createElement('canvas');
    frameBuf.current.width = sz.w;
    frameBuf.current.height = sz.h;
    l.hasFrame = false;
    if (p.canCaptureFrame()) {
      try {
        p.captureFrame(frameBuf.current.getContext('2d')!, sz.w, sz.h, rotNow());
        l.hasFrame = true;
      } catch {
        notify('Could not capture this frame.');
      }
    }
    setDrawHint(l.hasFrame ? '' : 'Drawing over the live player — saved as a replayable overlay.');
    l.shapes = [];
    l.active = null;
    l.drawing = true;
    setDrawing(true);
    setNoteText('');
    setCanvasMode('draw');
    redraw();
    showHud();
  };

  const exitDraw = () => {
    const l = live.current;
    l.drawing = false;
    l.shapes = [];
    l.active = null;
    setDrawing(false);
    setCanvasMode('off');
    syncNotePanel(l.player?.getTime() ?? 0);
  };

  const saveNote = async () => {
    const l = live.current;
    const c = canvasRef.current;
    if (!c) return;
    const note = makeNote(l.capturedTime, noteText, prefs.userName, {
      shapes: l.shapes,
      canvasW: c.width,
      canvasH: c.height,
      image: l.hasFrame ? c.toDataURL('image/jpeg', 0.72) : shapesThumb(l.shapes, c.width, c.height),
      ...(leadRef.current !== MAIN ? { angle: leadRef.current } : {})
    });
    const list = [...notesRef.current, note].sort(byTime);
    exitDraw();
    await persist(list);
    afterChange(note.time);
  };

  const undo = () => {
    live.current.shapes.pop();
    redraw();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const l = live.current;
    if (!l.drawing) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = pointAt(e.currentTarget, e, rotNow());
    const { tool: t, color: col, size: sz } = toolRef.current;
    l.active = t === 'pen' ? { tool: 'pen', color: col, size: sz, points: [pt] } : { tool: t, color: col, size: sz, a: pt, b: pt };
    redraw();
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const a = live.current.active;
    if (!a) return;
    const pt = pointAt(e.currentTarget, e, rotNow());
    if (a.tool === 'pen') a.points.push(pt);
    else a.b = pt;
    redraw();
  };
  const onPointerUp = () => {
    const l = live.current;
    if (!l.active) return;
    l.shapes.push(l.active);
    l.active = null;
    redraw();
  };

  /* ---------- notes and threads ---------- */
  const replaceNote = async (next: Note) => {
    await persist(notesRef.current.map((n) => (n.id === next.id ? next : n)));
    if (lightbox?.id === next.id) setLightbox(next);
    afterChange();
  };

  const removeNote = (note: Note) => {
    if (!writable) return notify(READ_ONLY);
    setAsk({
      title: 'Delete this note?',
      message: 'It goes to Recently deleted, where it can be put back.',
      yes: 'Delete',
      run: () =>
        void (async () => {
          /* kept aside first, so a mis-click is never final */
          const rows = addToTrash(trash, note);
          await window.matNotes.store.set(trashKey, JSON.stringify(rows));
          setTrash(rows);
          await persist(notesRef.current.filter((n) => n.id !== note.id));
          if (lightbox?.id === note.id) setLightbox(null);
          afterChange();
        })()
    });
  };

  const restore = async (index: number) => {
    if (!writable) return notify(READ_ONLY);
    const row = trash[index];
    if (!row) return;
    const already = notesRef.current.some((n) => n.id === row.note.id);
    if (!already) await persist([...notesRef.current, row.note].sort(byTime));
    const rows = trash.filter((_, i) => i !== index);
    await window.matNotes.store.set(trashKey, JSON.stringify(rows));
    setTrash(rows);
    afterChange();
    notify(already ? 'That note was already back.' : 'Restored the note at ' + fmt(row.note.time) + '.');
  };

  /* this session's notes as one file, in Video Notes' per-session export shape */
  const exportSession = async () => {
    if (!current || !notesRef.current.length) return notify('Nothing to export yet.');
    const e = current.entry;
    let summaryText = '';
    try {
      const raw = await window.matNotes.store.get(siblingKey(e.key, SUMMARY_PREFIX));
      summaryText = raw ? ((JSON.parse(raw) as { text?: string }).text ?? '') : '';
    } catch {
      summaryText = '';
    }
    const payload = {
      video: entryName(e),
      summary: summaryText,
      source: { kind: e.kind, videoId: e.videoId ?? null, url: e.url ?? null, fileName: e.fileName ?? null },
      exported: new Date().toISOString(),
      notes: notesRef.current
    };
    const file = await window.matNotes.files.saveText(safeFileName(entryName(e)) + '-notes', JSON.stringify(payload, null, 2), 'json');
    if (file) notify('Saved ' + notesRef.current.length + ' notes to ' + file + '.');
  };

  const saveImage = async (n: Note) => {
    if (!n.image || !current) return;
    const file = await window.matNotes.files.saveImage(safeFileName(entryName(current.entry)) + ' ' + fmt(n.time).replace(/:/g, '-'), n.image);
    if (file) notify('Saved the drawing to ' + file + '.');
  };

  /* ---------- camera angles ---------- */
  const saveAngles = async (list: Angle[], removed: string[] = []): Promise<void> => {
    anglesRef.current = list;
    setAngles(list);
    const ok = await window.matNotes.store.set(siblingKey(key, ANGLES_PREFIX), anglesRecord(list, removed));
    if (!ok) notify('The angles could not be saved: is this vault read-only?');
  };

  const angleName = (id: string): string => (id === MAIN ? 'The main video' : (anglesRef.current.find((a) => a.id === id)?.label ?? 'That angle'));

  /* makes an angle the large one; quiet is for a jump, which says nothing if it cannot */
  const makeLead = (id: string, quiet = false): boolean => {
    const sp = live.current.player;
    if (!sp || id === leadRef.current) return true;
    if (missing[id]) {
      if (!quiet) notify(angleName(id) + '’s video file could not be found. Locate it under Angles.');
      return false;
    }
    if (!sp.setLead(id)) {
      if (!quiet) {
        const st = sp.status(id);
        notify(angleName(id) + (!sp.isReady(id) ? ' is still loading.' : st === 'before' ? ' has not started yet at this moment.' : ' has already ended at this moment.'));
      }
      return false;
    }
    const was = leadRef.current;
    setLeadId(id);
    if (secondRef.current === id) setSecond(was);
    clearHideTimer();
    live.current.overlayRemaining = 0;
    hideOverlay();
    applyRotation();
    live.current.overlayKey = null;
    syncOverlay(sp.getTime(), true);
    return true;
  };

  const pickTile = (id: string) => {
    if (layoutRef.current === 'side') return setSecond(id);
    makeLead(id);
  };

  const setLayout = (next: 'lead' | 'side') => {
    layoutRef.current = next;
    setLayoutState(next);
    if (next === 'side' && (!secondRef.current || secondRef.current === leadRef.current)) {
      const others = [MAIN, ...anglesRef.current.map((a) => a.id)].filter((id) => id !== leadRef.current);
      setSecond(others[0] ?? '');
    }
  };

  const addFileAngle = async () => {
    const v = await window.matNotes.video.open();
    if (!v) return;
    const a: Angle = { id: newAngleId(), label: nextLabel(anglesRef.current), kind: 'file', fileName: v.name, size: v.size, filePath: v.path, offset: 0, created: Date.now() };
    await saveAngles([...anglesRef.current, a]);
    notify('Added ' + a.label + '. Line it up under Angles if it does not start with the main video.');
  };

  const addYouTubeAngle = (text: string): boolean => {
    const yt = parseYouTube(text);
    if (!yt) {
      notify('That does not look like a YouTube link.');
      return false;
    }
    const a: Angle = { id: newAngleId(), label: nextLabel(anglesRef.current), kind: 'youtube', videoId: yt.videoId, url: 'https://www.youtube.com/watch?v=' + yt.videoId, offset: 0, created: Date.now() };
    void saveAngles([...anglesRef.current, a]);
    return true;
  };

  const updateAngle = (id: string, patch: Partial<Angle>) => saveAngles(anglesRef.current.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  const nudgeAngle = (id: string, by: number) => {
    const a = anglesRef.current.find((x) => x.id === id);
    if (a) void updateAngle(id, { offset: round3(a.offset + by) });
  };

  const stepAngle = (id: string, by: number) => {
    const ap = live.current.player?.angle(id);
    if (!ap) return;
    ap.setTime(Math.max(0, ap.getTime() + by));
    setTimeout(() => setAngleTick((n) => n + 1), 60);
  };

  const matchAngle = (id: string) => {
    const sp = live.current.player;
    const ap = sp?.angle(id);
    if (!sp || !ap) return;
    const offset = offsetFromMarks(sp.getTime(), ap.getTime());
    void updateAngle(id, { offset });
    notify('Lined up: ' + angleName(id) + ' is ' + fmtOffset(offset) + ' from the main video.');
  };

  const setLiningMode = (on: boolean) => {
    const sp = live.current.player;
    if (!sp) return;
    if (on) {
      makeLead(MAIN, true);
      sp.setLocked(false);
    } else sp.setLocked(true);
    setLining(on);
  };

  const removeAngle = (id: string) => {
    setAsk({
      title: 'Remove this angle?',
      message: angleName(id) + ' is taken off this session. Its video file is not touched, and notes drawn on it show on the main video instead.',
      yes: 'Remove',
      run: () => {
        if (leadRef.current === id) makeLead(MAIN, true);
        if (secondRef.current === id) setSecond('');
        void saveAngles(
          anglesRef.current.filter((a) => a.id !== id),
          [id]
        );
      }
    });
  };

  const locateAngle = async (id: string) => {
    const v = await window.matNotes.video.open();
    if (v) void updateAngle(id, { filePath: v.path, fileName: v.name, size: v.size });
  };

  /* an import added notes: read them again */
  const reloadSeq = useSessions((st) => st.reloadSeq);
  useEffect(() => {
    if (!reloadSeq || !key) return;
    void (async () => {
      const list = parseNotes(await window.matNotes.store.get(key)).sort(byTime);
      if (live.current.key !== key) return;
      notesRef.current = list;
      setNotes(list);
      useSessions.getState().setNotes(key, list);
      afterChange();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadSeq]);

  /* another page asked to show a moment (the Summary tab's notes list) */
  const jump = useSessions((st) => st.jump);
  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || jump.seq === jumped.current || !ready) return;
    jumped.current = jump.seq;
    jumpTo(jump.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump, ready]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    if (!props.active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.isContentEditable) return;
      if (document.querySelector('[role="dialog"]')) return;
      /* the keys are Help's table (shared/help.ts), so Help lists exactly these */
      if (isKey(e, 'review.hide')) return muteOverlay();
      if (!live.current.player) return;
      if (isKey(e, 'review.undo') && live.current.drawing) {
        e.preventDefault();
        return undo();
      }
      if (isKey(e, 'review.play')) {
        e.preventDefault();
        togglePlay();
      } else if (isKey(e, 'review.back')) skip(-5);
      else if (isKey(e, 'review.forward')) skip(5);
      else if (isKey(e, 'review.nextNote')) playToNextNote();
      else if (isKey(e, 'review.mute')) toggleMute();
      else if (isKey(e, 'review.rotate')) rotate();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!current) {
    return (
      <div className={styles.empty} data-testid="review-empty">
        <p>No session is open.</p>
        <button type="button" className="primary" onClick={() => showSubTab('review', 'sessions')}>
          Choose a session
        </button>
        {/* the player's elements exist from the start, so opening a session can use them */}
        <div hidden>
          <div ref={wrapRef}>
            <div ref={rotorRef}>
              <video ref={videoRef} />
              <div ref={ytRef} />
              <canvas ref={canvasRef} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const panelNote = notes.find((n) => n.id === panelNoteId) ?? null;
  const panelThread = panelNote ? commentsOf(panelNote, legacy) : [];
  const disabled = !ready;
  const quiet = prefs.muted || prefs.volume === 0;
  const sideOn = angles.length > 0 && layout === 'side' && !!second;
  const sp = live.current.player;
  const slotState = (id: string): string => {
    if (id === lead || !sp) return '';
    if (missing[id]) return 'File not found';
    if (!sp.has(id) || !sp.isReady(id)) return 'Loading…';
    const st = sp.status(id);
    return st === 'before' ? 'Not started' : st === 'after' ? 'Ended' : '';
  };
  const tiles: TileInfo[] = angles.length
    ? [
        { id: MAIN, label: 'Main video', kind: current.entry.kind === 'youtube' ? ('youtube' as const) : ('file' as const) },
        ...angles.map((a) => ({ id: a.id, label: a.label, kind: a.kind }))
      ]
        .filter((t) => t.id !== lead && !(sideOn && t.id === second))
        .map((t) => ({ ...t, state: slotState(t.id) }))
    : [];
  const setSlot = (id: string) => (el: HTMLDivElement | null) => {
    if (el) slotEls.current.set(id, el);
    else slotEls.current.delete(id);
  };
  const setTileBox = (id: string, el: HTMLDivElement | null) => {
    if (el) tileEls.current.set(id, el);
    else tileEls.current.delete(id);
  };

  return (
    <div className={styles.workspace} data-testid="review-session">
      <section className={styles.stage}>
        <div className={styles.titleRow}>
          <h2 className={styles.title} data-testid="review-title">
            {entryName(current.entry)}
          </h2>
          <span className={`${styles.where} mono`} data-testid="review-source">
            {current.entry.kind === 'youtube'
              ? (current.entry.url ?? '') + (current.entry.segment ? '  (' + fmt(segStart) + '–' + fmt(segEnd) + ')' : '')
              : (current.video?.path ?? current.entry.filePath ?? '')}
          </span>
          <span className={styles.grow} />
          <button
            type="button"
            className={`${styles.small} ${anglesOpen ? styles.selected : ''}`}
            aria-pressed={anglesOpen}
            onClick={() => (anglesOpen ? (lining && setLiningMode(false), setAnglesOpen(false)) : setAnglesOpen(true))}
            title="Add and line up other camera angles"
            data-testid="angles-btn"
          >
            {angles.length ? 'Angles (' + (angles.length + 1) + ')' : 'Angles'}
          </button>
          {!writable && (
            <span className={styles.readOnly} title={READ_ONLY} data-testid="review-readonly">
              Read-only
            </span>
          )}
        </div>
        <div ref={areaRef} className={styles.angleArea} onPointerMove={idleSoon}>
        <div className={styles.stageVideo} data-layout={sideOn ? 'side' : 'lead'}>
          <div ref={wrapRef} className={styles.videoWrap} data-testid="video-wrap" data-lead={lead}>
            <div ref={rotorRef} className={styles.rotor}>
              <canvas
                ref={canvasRef}
                className={styles.canvas}
                data-mode="off"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                data-testid="draw-canvas"
              />
            </div>

            {!drawing && (
              <div
                className={`${styles.hud} ${idle ? styles.idle : ''} ${prefs.hudOpen ? '' : styles.hudCollapsed} ${panelNote && stripOpen ? styles.hudRaised : ''}`}
                data-testid="hud"
              >
                <button
                  type="button"
                  className={styles.hudToggle}
                  aria-expanded={prefs.hudOpen}
                  title={prefs.hudOpen ? 'Collapse the controls' : 'Show the controls'}
                  onClick={() => void setPlayerPrefs({ hudOpen: !prefs.hudOpen })}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M2.8 10.6 8 5.4l5.2 5.2" />
                  </svg>
                  <span className="sr">{prefs.hudOpen ? 'Collapse the controls' : 'Show the controls'}</span>
                </button>
                <div className={styles.hudControls}>
                  <button type="button" className={styles.hudBtn} disabled={disabled} onClick={togglePlay} title="Play / pause (Space)" data-testid="play">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d={playing ? 'M4 2.5h3v11H4zM9 2.5h3v11H9z' : 'M4 2.5v11l9-5.5z'} />
                    </svg>
                    <span className="sr">{playing ? 'Pause' : 'Play'}</span>
                  </button>
                  <button type="button" className={styles.hudBtn} disabled={disabled} onClick={() => skip(-5)} title="Back 5 seconds (←)" data-testid="back">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M8 3V1L4 4l4 3V5a4 4 0 1 1-4 4H2.4A5.6 5.6 0 1 0 8 3z" />
                    </svg>
                    <span className="sr">Back 5 seconds</span>
                  </button>
                  <button type="button" className={styles.hudBtn} disabled={disabled} onClick={() => skip(5)} title="Forward 5 seconds (→)" data-testid="forward">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M8 3V1l4 3-4 3V5a4 4 0 1 0 4 4h1.6A5.6 5.6 0 1 1 8 3z" />
                    </svg>
                    <span className="sr">Forward 5 seconds</span>
                  </button>
                  <button type="button" className={`${styles.hudBtn} ${styles.next}`} disabled={disabled} onClick={playToNextNote} title="Play until the next note (N)" data-testid="next-note">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3 2.5v11l8-5.5z" />
                      <path d="M12 2.5h2v11h-2z" />
                    </svg>
                    <span className="sr">Play until the next note</span>
                  </button>
                  <span className={`${styles.hudTime} mono`} data-testid="time">
                    {fmt(time)} / {fmt(duration)}
                  </span>
                  <button
                    type="button"
                    className={`${styles.hudBtn} ${styles.rate} ${rate !== 1 ? styles.on : ''}`}
                    disabled={disabled}
                    onClick={cycleRate}
                    title="Playback speed: click to cycle"
                    data-testid="rate"
                  >
                    {rate}×
                  </button>
                  <button
                    type="button"
                    className={`${styles.hudBtn} ${styles.stroke} ${rotation ? styles.on : ''}`}
                    disabled={disabled}
                    onClick={rotate}
                    title={'Rotate the video (R), now ' + rotation + '°'}
                    data-testid="rotate"
                    data-rotation={rotation}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M13.5 8a5.5 5.5 0 1 1-1.9-4.2M13.5 1.5v3h-3" />
                    </svg>
                    <span className="sr">Rotate the video</span>
                  </button>
                  <span className={styles.sound}>
                    <button
                      type="button"
                      className={`${styles.hudBtn} ${styles.stroke} ${quiet ? styles.muted : ''}`}
                      disabled={disabled}
                      onClick={toggleMute}
                      title={prefs.muted ? 'Unmute (M)' : 'Mute (M)'}
                      aria-pressed={prefs.muted}
                      data-testid="mute"
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path
                          d={
                            quiet
                              ? 'M7 2.5 3.8 5.2H1.5v5.6h2.3L7 13.5zM10.2 6.2l3.6 3.6M13.8 6.2l-3.6 3.6'
                              : 'M7 2.5 3.8 5.2H1.5v5.6h2.3L7 13.5zM9.6 5.2a3.6 3.6 0 0 1 0 5.6M11.6 3.1a6.4 6.4 0 0 1 0 9.8'
                          }
                        />
                      </svg>
                      <span className="sr">{prefs.muted ? 'Unmute' : 'Mute'}</span>
                    </button>
                    <input
                      type="range"
                      className={styles.volume}
                      min={0}
                      max={1}
                      step={0.01}
                      value={prefs.volume}
                      disabled={disabled}
                      aria-label="Volume"
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        /* dragging up from silence is an unmute */
                        void setPlayerPrefs(v > 0 && prefs.muted ? { volume: v, muted: false } : { volume: v });
                      }}
                    />
                  </span>
                  <span className={styles.sep} aria-hidden="true" />
                  <label className={styles.switch} title="Pause playback whenever a note's moment is reached">
                    <input
                      type="checkbox"
                      checked={prefs.autoPause}
                      onChange={(e) => {
                        if (!e.target.checked) live.current.playTarget = null;
                        void setPlayerPrefs({ autoPause: e.target.checked });
                      }}
                      data-testid="auto-pause"
                    />
                    <span className={styles.track} aria-hidden="true">
                      <span className={styles.knob} />
                    </span>
                    <span className={styles.switchLabel}>Pause at notes</span>
                  </label>
                  <label className={styles.hold} title="How long a drawing stays on screen once playback reaches it">
                    <span className={styles.label}>Hold</span>
                    <input
                      type="range"
                      min={HOLD_MIN}
                      max={HOLD_MAX}
                      step={0.01}
                      value={prefs.overlayHold}
                      aria-label="Drawing hold time"
                      onChange={(e) => void setPlayerPrefs({ overlayHold: clampHold(parseFloat(e.target.value)) })}
                      data-testid="hold"
                    />
                    <span className={`${styles.holdValue} mono`}>{prefs.overlayHold.toFixed(2)}s</span>
                  </label>
                  <button
                    type="button"
                    className={`primary ${styles.mark}`}
                    disabled={disabled || !writable}
                    title={writable ? 'Pause here and draw on the frame' : READ_ONLY}
                    onClick={enterDraw}
                    data-testid="create-note"
                  >
                    Create Note
                  </button>
                </div>
              </div>
            )}

            {panelNote && !drawing && (
              <div className={`${styles.noteView} ${stripOpen ? '' : styles.noteViewCollapsed}`} data-testid="note-view">
                <button
                  type="button"
                  className={styles.noteViewToggle}
                  aria-expanded={stripOpen}
                  title={stripOpen ? 'Hide the note' : 'Show the note'}
                  onClick={() => {
                    setStripOpen(!stripOpen);
                    void setPlayerPrefs({ notePanelOpen: !stripOpen });
                  }}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M2.8 10.6 8 5.4l5.2 5.2" />
                  </svg>
                  <span className="sr">{stripOpen ? 'Hide the note' : 'Show the note'}</span>
                </button>
                <div className={styles.noteViewBody}>
                  <div className={`${styles.noteViewTime} mono`}>{fmt(panelNote.time)}</div>
                  <div className={`${styles.noteViewText} ${panelThread.length ? '' : styles.dim}`} data-testid="note-view-text">
                    {panelThread.length
                      ? panelThread.map((c) => (
                          <div key={c.id} className={styles.nvCmt}>
                            {authorOf(c) && <span className={styles.nvWho}>{authorOf(c)}</span>}
                            <LinkedText text={c.text} vaultId={sessionVault} />
                          </div>
                        ))
                      : 'Drawing only'}
                  </div>
                </div>
              </div>
            )}
          </div>
          {sideOn && (
            <div ref={sideRef} className={styles.sideWrap} data-testid="side-view" data-angle-id={second}>
              <button type="button" className={styles.sideSwap} disabled={drawing} onClick={() => makeLead(second)} title="Make this the large angle" data-testid="side-swap">
                ⇄ Make large
              </button>
            </div>
          )}
        </div>

        <AngleTiles tiles={tiles} disabled={drawing || lining} side={sideOn} setBox={setTileBox} onPick={pickTile} />

        {/* the pictures themselves, lined up with the boxes above */}
        <div className={styles.angleLayer}>
          <div className={styles.slot} ref={setSlot(MAIN)} data-testid="slot-main">
            <div data-spin className={styles.spin}>
              <video ref={videoRef} playsInline preload="metadata" data-testid="video" />
              <div ref={ytRef} className={styles.yt} />
            </div>
            {slotState(MAIN) && <span className={styles.slotState}>{slotState(MAIN)}</span>}
          </div>
          {angles.map((a) => (
            <div key={a.id} className={styles.slot} ref={setSlot(a.id)} data-testid="slot" data-angle-id={a.id}>
              <div data-spin className={styles.spin} />
              {slotState(a.id) && (
                <span className={styles.slotState} data-testid="slot-state">
                  {slotState(a.id)}
                </span>
              )}
            </div>
          ))}
        </div>
        </div>

        <div className={styles.timeline}>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.01}
            value={Math.min(time, duration || 100)}
            disabled={disabled}
            aria-label="Seek"
            onChange={(e) => {
              const t = parseFloat(e.target.value);
              live.current.player?.setTime(t);
              setTime(t);
              syncOverlay(t, true); /* scrubbing while paused gets no ticks */
            }}
            data-testid="seek"
          />
          <div className={styles.marks}>
            {duration > 0 &&
              notes.map((n) => {
                const lines = noteLines(n, legacy);
                return (
                  <button
                    key={n.id}
                    type="button"
                    className={styles.markTick}
                    style={{ left: (n.time / duration) * 100 + '%' }}
                    title={fmt(n.time) + (lines.length ? ' — ' + lines.join('  ·  ') : '')}
                    aria-label={'Note at ' + fmt(n.time)}
                    onClick={() => jumpTo(n.time, n)}
                    data-testid="mark"
                  />
                );
              })}
          </div>
        </div>

        {anglesOpen && !drawing && (
          <AnglesPanel
            mainLabel={current.entry.kind === 'youtube' ? 'Main video (YouTube)' : (current.entry.fileName ?? 'Main video')}
            angles={angles}
            writable={writable}
            lining={lining}
            layout={layout}
            missing={missing}
            sessionTime={time}
            angleTime={(id) => live.current.player?.angle(id)?.getTime() ?? 0}
            onAddFile={() => void addFileAngle()}
            onAddYouTube={addYouTubeAngle}
            onLabel={(id, label) => void updateAngle(id, { label })}
            onNudge={nudgeAngle}
            onStep={stepAngle}
            onMatch={matchAngle}
            onRemove={removeAngle}
            onLocate={(id) => void locateAngle(id)}
            onLayout={setLayout}
            onLining={setLiningMode}
            onClose={() => {
              if (lining) setLiningMode(false);
              setAnglesOpen(false);
            }}
          />
        )}

        {drawing && (
          <div className={styles.drawBar} data-testid="draw-toolbar">
            <div className={styles.drawRow}>
              <span className={styles.label}>Tool</span>
              {(['pen', 'arrow', 'rect'] as Tool[]).map((t) => (
                <button key={t} type="button" className={`${styles.toolBtn} ${tool === t ? styles.selected : ''}`} aria-pressed={tool === t} onClick={() => setTool(t)} data-testid={'tool-' + t}>
                  {t === 'pen' ? 'Pen' : t === 'arrow' ? 'Arrow' : 'Box'}
                </button>
              ))}
              <span className={`${styles.label} ${styles.gap}`}>Colour</span>
              <span className={styles.swatches}>
                {PEN_COLOURS.map((c) => (
                  <button
                    key={c.color}
                    type="button"
                    className={`${styles.swatch} ${color === c.color ? styles.selected : ''}`}
                    style={{ background: c.color }}
                    aria-label={c.name}
                    aria-pressed={color === c.color}
                    onClick={() => setColor(c.color)}
                  />
                ))}
              </span>
              <label className={`${styles.customColour} ${PEN_COLOURS.some((c) => c.color === color) ? '' : styles.selected}`} title="Any other colour">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Custom colour" />
              </label>
              <span className={`${styles.label} ${styles.gap}`}>Brush</span>
              {PEN_SIZES.map((s) => (
                <button key={s.size} type="button" className={`${styles.sizeBtn} ${size === s.size ? styles.selected : ''}`} aria-label={s.name} aria-pressed={size === s.size} onClick={() => setSize(s.size)}>
                  <span className={styles.dot} style={{ width: s.size + 2, height: s.size + 2 }} />
                </button>
              ))}
              <span className={styles.grow} />
              <button type="button" onClick={undo} title="Undo (Ctrl+Z)" data-testid="undo">
                Undo
              </button>
              <button
                type="button"
                onClick={() => {
                  live.current.shapes = [];
                  redraw();
                }}
              >
                Clear drawing
              </button>
            </div>
            <textarea className={styles.noteText} placeholder="Add a note for this moment (optional)" value={noteText} onChange={(e) => setNoteText(e.target.value)} data-testid="note-text" />
            <div className={styles.drawActions}>
              <span className={styles.drawHint}>{drawHint}</span>
              <button type="button" onClick={exitDraw} data-testid="cancel-note">
                Cancel
              </button>
              <button type="button" className="primary" onClick={() => void saveNote()} data-testid="save-note">
                Save note
              </button>
            </div>
          </div>
        )}
      </section>

      <aside className={`${styles.panel} mn-panel`}>
        <header className={styles.panelHead}>
          <span className={styles.panelTitle} data-testid="notes-heading">
            {notes.length ? 'Notes (' + notes.length + ')' : 'Notes'}
          </span>
          <span className={styles.grow} />
          <button type="button" className={styles.small} disabled={!notes.length} onClick={() => void exportSession()} title="Save this session's notes as a file" data-testid="export-session">
            Export
          </button>
        </header>
        {tagCounts(notes).length > 0 && (
          <div className={styles.tagBar} data-testid="tag-bar">
            <button type="button" className={`${styles.tagChip} ${tagFilter ? '' : styles.tagOn}`} onClick={() => setTagFilter('')} data-testid="tag-all">
              All
            </button>
            {tagCounts(notes).map((t) => (
              <button
                key={t.tag}
                type="button"
                className={`${styles.tagChip} ${tagFilter.toLowerCase() === t.tag.toLowerCase() ? styles.tagOn : ''}`}
                onClick={() => setTagFilter(tagFilter.toLowerCase() === t.tag.toLowerCase() ? '' : t.tag)}
                data-testid="tag-filter"
              >
                {t.tag} <span className={styles.dim}>{t.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className={styles.notesList} ref={listRef} data-testid="notes-list">
          {!notes.length && <div className={styles.noteEmpty}>No notes yet. Pause where you want, then click “Create Note” to draw on the frame and save it.</div>}
          {notes.filter((n) => !tagFilter || hasTag(n, tagFilter)).map((n) => (
            <NoteItem
              key={n.id}
              note={n}
              knownTags={tagCounts(notes).map((t) => t.tag)}
              onTag={(tag) => void replaceNote(withTag(n, tag))}
              onUntag={(tag) => void replaceNote(withoutTag(n, tag))}
              current={n.id === panelNoteId}
              writable={writable}
              userName={prefs.userName}
              legacy={legacy}
              vaultId={sessionVault}
              onJump={() => jumpTo(n.time, n)}
              onView={() => setLightbox(n)}
              onDelete={() => removeNote(n)}
              onComment={(text) => {
                const next = withComment(n, text, prefs.userName, legacy);
                if (next) void replaceNote(next);
              }}
              onDeleteComment={(id) =>
                setAsk({ title: 'Delete this comment?', message: 'It is taken off the thread.', yes: 'Delete', run: () => void replaceNote(withoutComment(n, id, legacy)) })
              }
            />
          ))}
        </div>
        {trash.length > 0 && (
          <button type="button" className={styles.linkBtn} onClick={() => setTrashOpen(true)} data-testid="trash-btn">
            Recently deleted ({trash.length})
          </button>
        )}
      </aside>

      {lightbox && (
        <Dialog title={'Note at ' + fmt(lightbox.time)} onClose={() => setLightbox(null)} wide testId="lightbox">
          {lightbox.image && <img className={styles.lbImg} src={lightbox.image} alt="The note's drawing" />}
          <div className={styles.lbText}>
            {noteLines(lightbox, legacy).map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
          <div className={styles.lbActions}>
            <button type="button" className="danger" disabled={!writable} onClick={() => removeNote(lightbox)}>
              Delete
            </button>
            <span className={styles.grow} />
            <button type="button" disabled={!lightbox.image} onClick={() => void saveImage(lightbox)} data-testid="save-image">
              Save image
            </button>
            <button type="button" onClick={() => setLightbox(null)}>
              Close
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                const n = lightbox;
                setLightbox(null);
                jumpTo(n.time, n);
              }}
            >
              Jump to this moment
            </button>
          </div>
        </Dialog>
      )}

      {trashOpen && (
        <Dialog title="Recently deleted" onClose={() => setTrashOpen(false)} wide testId="trash">
          {!trash.length && <p className={styles.noteEmpty}>Nothing deleted from this session.</p>}
          <div className={styles.trashList}>
            {trash.map((row, i) => (
              <div key={String(row.note.id) + row.deleted} className={styles.trashRow}>
                {row.note.image && <img className={styles.trashThumb} src={row.note.image} alt="" />}
                <div className={styles.trashMain}>
                  <div className={`${styles.noteTime} mono`}>{fmt(row.note.time)}</div>
                  <div className={styles.trashText}>{noteLines(row.note, legacy).join('  ·  ') || 'Drawing only'}</div>
                  <div className={styles.trashWhen}>{row.deleted ? 'deleted ' + relTime(row.deleted) : ''}</div>
                </div>
                <button type="button" disabled={!writable} onClick={() => void restore(i)} data-testid="restore">
                  Restore
                </button>
              </div>
            ))}
          </div>
          <div className={styles.lbActions}>
            <span className={styles.grow} />
            <button type="button" onClick={() => setTrashOpen(false)}>
              Close
            </button>
          </div>
        </Dialog>
      )}

      {ask && (
        <Confirm
          title={ask.title}
          message={ask.message}
          yes={ask.yes}
          danger
          onNo={() => setAsk(null)}
          onYes={() => {
            const run = ask.run;
            setAsk(null);
            run();
          }}
        />
      )}
    </div>
  );
}

/* One moment in the notes list: its time, its thread, and a box to add to it. */
function NoteItem(props: {
  note: Note;
  current: boolean;
  writable: boolean;
  userName: string;
  legacy: string;
  vaultId: string;
  onJump: () => void;
  onView: () => void;
  onDelete: () => void;
  onComment: (text: string) => void;
  onDeleteComment: (id: string) => void;
  /** tags already used in this session, offered while typing */
  knownTags: string[];
  onTag: (tag: string) => void;
  onUntag: (tag: string) => void;
}) {
  const { note } = props;
  const [draft, setDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const tags = tagsOf(note);
  const addTag = (): void => {
    if (!tagDraft.trim()) return;
    props.onTag(tagDraft);
    setTagDraft('');
  };
  const thread = commentsOf(note, props.legacy);
  const post = () => {
    if (!draft.trim()) return;
    props.onComment(draft);
    setDraft('');
  };
  return (
    <div className={`${styles.noteItem} ${props.current ? styles.current : ''}`} data-current={props.current} onClick={props.onJump} data-testid="note-item" data-note-id={note.id}>
      <div className={styles.noteBody}>
        <div className={`${styles.noteTime} mono`}>{fmt(note.time)}</div>
        {!thread.length && <div className={`${styles.cmtText} ${styles.dim}`}>Drawing only</div>}
        {thread.map((c) => (
          <div key={c.id} className={styles.cmt} data-testid="comment">
            {authorOf(c) && <span className={styles.cmtAuthor}>{authorOf(c)}</span>}
            <span className={styles.cmtText}>
              <LinkedText text={c.text} vaultId={props.vaultId} />
            </span>
            <button
              type="button"
              className={styles.cmtDel}
              disabled={!props.writable}
              title={props.writable ? 'Delete this comment' : READ_ONLY}
              aria-label="Delete this comment"
              onClick={(e) => {
                e.stopPropagation();
                props.onDeleteComment(c.id);
              }}
            >
              ✕
            </button>
          </div>
        ))}
        <div className={styles.noteTags} onClick={(e) => e.stopPropagation()} data-testid="note-tags">
          {tags.map((t) => (
            <span key={t} className={styles.tagChip} data-testid="note-tag">
              {t}
              {props.writable && (
                <button type="button" className={styles.tagX} aria-label={'Remove the tag ' + t} onClick={() => props.onUntag(t)}>
                  ✕
                </button>
              )}
            </span>
          ))}
          {props.writable && (
            <input
              type="text"
              className={styles.tagInput}
              value={tagDraft}
              list={'tags-' + note.id}
              placeholder="+ tag"
              aria-label="Add a tag, such as guard pass or sweep"
              onChange={(e) => setTagDraft(e.target.value)}
              onBlur={addTag}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addTag();
                }
              }}
              data-testid="tag-input"
            />
          )}
          <datalist id={'tags-' + note.id}>
            {props.knownTags
              .filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()))
              .map((t) => (
                <option key={t} value={t} />
              ))}
          </datalist>
        </div>
        {/* clicking the row jumps the video, which must not happen while typing */}
        <div className={`${styles.cmtAdd} ${draft.trim() ? styles.ready : ''}`} onClick={(e) => e.stopPropagation()}>
          <input
            type="text"
            className={styles.cmtInput}
            value={draft}
            disabled={!props.writable}
            placeholder={!props.writable ? 'Read-only — comments cannot be added' : props.userName ? 'Add a comment as ' + props.userName + '…' : 'Add a comment…'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                post();
              }
            }}
            data-testid="comment-input"
          />
          <button type="button" className={styles.cmtPost} disabled={!props.writable} onClick={post}>
            Post
          </button>
        </div>
      </div>
      <button
        type="button"
        className={styles.iconBtn}
        title="View drawing"
        aria-label="View drawing"
        onClick={(e) => {
          e.stopPropagation();
          props.onView();
        }}
        data-testid="view-drawing"
      >
        ⛶
      </button>
      <button
        type="button"
        className={`${styles.iconBtn} ${styles.del}`}
        disabled={!props.writable}
        title={props.writable ? 'Delete note' : READ_ONLY}
        aria-label="Delete note"
        onClick={(e) => {
          e.stopPropagation();
          props.onDelete();
        }}
        data-testid="delete-note"
      >
        ✕
      </button>
    </div>
  );
}
