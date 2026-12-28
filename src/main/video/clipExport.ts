/*
 * Cutting a clip out of a video with ffmpeg, from Video Notes' clipexport.js.
 *
 * In: the source file, an in and an out point in seconds of that file, a name and the
 * clip's edit. Out: a new .mp4 holding only that stretch. The source is never touched,
 * and an existing file is never overwritten.
 *
 * The cut is re-encoded (H.264 and AAC, which every phone plays) so it starts exactly on
 * the in point rather than on the keyframe before it. A "quick cut" copies the streams:
 * instant and lossless, but it may start a little early and cannot change the picture,
 * so an edited clip is always encoded.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { normaliseEdit, type ClipEdit, type Crop } from '@shared/clipEdit';
import { freeBytesOf, launch, type Handle } from './proc.ts';
import type { Tools } from './tools.ts';

/* the last lines a program printed, for the error log */
const lastLines = (text: string): string => text.split(/\r?\n/).filter((l) => l.trim()).slice(-12).join('\n');

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/* A typed name made safe as a Windows file name. "12:03" becomes "12.03". */
export function safeClipName(name: unknown, fallback = 'Clip'): string {
  let n = String(name ?? '')
    .replace(/(\d):(?=\d)/g, '$1.')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ');
  const trim = (s: string): string => s.replace(/^[.\s]+|[.\s]+$/g, '');
  n = trim(n);
  if (Array.from(n).length > 100) n = trim(Array.from(n).slice(0, 100).join(''));
  if (!n) return fallback;
  if (RESERVED.test(n)) n = '_' + n;
  return n;
}

/* "name.mp4", "name (2).mp4"... the first that is not taken */
export function uniquePath(dir: string, base: string, ext: string, taken: (file: string) => boolean = fs.existsSync): string {
  let candidate = path.join(dir, base + ext);
  for (let i = 2; taken(candidate) && i < 1000; i++) candidate = path.join(dir, `${base} (${i})${ext}`);
  return candidate;
}

const secs = (n: number): string => Number(n).toFixed(3);

export function normaliseRotation(rotation: number): number {
  const r = (((Number(rotation) || 0) % 360) + 360) % 360;
  return r === 90 || r === 180 || r === 270 ? r : 0;
}

function rotationFilter(rotation: number): string {
  switch (normaliseRotation(rotation)) {
    case 90:
      return 'transpose=1';
    case 180:
      return 'hflip,vflip';
    case 270:
      return 'transpose=2';
    default:
      return '';
  }
}

/* a number the way ffmpeg's expressions read it: never an exponent */
const plain = (n: number): string => Number(n).toFixed(5).replace(/0+$/, '').replace(/\.$/, '') || '0';

export function orientationFilters(turn: number, mirror: boolean): string[] {
  const t = normaliseRotation(turn);
  if (mirror) {
    if (t === 0) return ['hflip'];
    if (t === 90) return ['transpose=1', 'hflip'];
    if (t === 180) return ['vflip'];
    return ['transpose=2', 'hflip'];
  }
  const f = rotationFilter(t);
  return f ? [f] : [];
}

/* fractions of the picture, worked out by ffmpeg against the picture it is given after
   turning; sides and corner made even, which the video format needs */
export function cropFilter(c: Crop): string {
  const part = (axis: string, v: number): string => `trunc(${axis}*${plain(v)}/2)*2`;
  return `crop=w=${part('iw', c.w)}:h=${part('ih', c.h)}:x=${part('iw', c.x)}:y=${part('ih', c.y)}`;
}

/* atempo takes 0.5 to 2 in one go, so a quarter speed is two halves */
export function tempoFilters(speed: number): string[] {
  const out: string[] = [];
  let r = Number(speed);
  if (!Number.isFinite(r) || r <= 0) return out;
  while (r < 0.5 - 1e-9) {
    out.push('atempo=0.5');
    r /= 0.5;
  }
  while (r > 2 + 1e-9) {
    out.push('atempo=2');
    r /= 2;
  }
  if (Math.abs(r - 1) > 1e-9) out.push('atempo=' + plain(r));
  return out;
}

/*
 * `rotation` is how the session shows the picture, `edit` the clip's own; applied in the
 * order a person sees them: turn, mirror, crop, speed. -ss and -t go before -i, so -t
 * counts the source's seconds and slow motion is not cut short.
 */
export function buildClipArgs(o: { src: string; start: number; end: number; out: string; rotation?: number; quick?: boolean; edit?: ClipEdit | null }): string[] {
  const len = o.end - o.start;
  const edit = normaliseEdit(o.edit);
  const turn = normaliseRotation((Number(o.rotation) || 0) + (edit?.turn ?? 0));
  const mirror = !!edit?.mirror;
  const speed = edit?.speed ?? 1;
  const mute = !!edit?.mute;
  const args = ['-hide_banner', '-nostdin', '-y', '-ss', secs(o.start), '-t', secs(len), '-i', o.src, '-map', '0:v:0'];
  if (!mute) args.push('-map', '0:a:0?');
  args.push('-sn', '-dn');
  if (o.quick && !edit && !turn) {
    args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero');
  } else {
    const chain = orientationFilters(turn, mirror)
      .concat(edit?.crop ? [cropFilter(edit.crop)] : [])
      .concat(['scale=trunc(iw/2)*2:trunc(ih/2)*2'])
      .concat(speed !== 1 ? ['setpts=PTS/' + plain(speed)] : []);
    args.push('-vf', chain.join(','));
    if (!mute && speed !== 1) args.push('-af', tempoFilters(speed).join(','));
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
    if (!mute) args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2');
  }
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-f', 'mp4', o.out);
  return args;
}

/** "out_time=00:00:03.500000" -> 3.5 s, "frame=12", "progress=end"; else null */
export function parseClipProgress(line: string): { time?: number; frame?: number; done?: boolean } | null {
  const s = String(line || '').trim();
  let m = /^out_time=(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(s);
  if (m) return { time: +m[1]! * 3600 + +m[2]! * 60 + parseFloat(m[3]!) };
  m = /^frame=(\d+)$/.exec(s);
  if (m) return { frame: +m[1]! };
  if (/^progress=end$/.test(s)) return { done: true };
  return null;
}

/* A newer ffmpeg writes a header even with nothing to put in it, so the size alone does
   not say; a run that reported progress but encoded no frame and no time made nothing. */
export function looksEmpty(o: { size: number; reported: boolean; frames: number; encoded: number }): boolean {
  if (!o.size) return true;
  return o.reported && !(o.frames > 0) && !(o.encoded > 0);
}

export function classifyClipError(text: string): { code: string; message: string } {
  const t = String(text || '');
  const rules: [string, RegExp, string][] = [
    ['space', /no space left|not enough space|disk full/i, 'There is not enough space on that drive.'],
    ['denied', /permission denied|access is denied/i, 'The clip could not be saved to that folder: access was denied.'],
    ['source', /no such file or directory|does not exist|could not find/i, 'The video file could not be found. If it is on a drive or a network share, check that it is connected.'],
    ['unreadable', /invalid data found|moov atom not found|could not find codec parameters|error opening input/i, 'That video file could not be read, so no clip was made.'],
    ['empty', /output file is empty|nothing was encoded|zero.length/i, 'There is nothing in the video at that point, so no clip was made.'],
    ['tool', /unrecognized option|unknown encoder|encoder.*not found|option .* not found/i, 'The video tool that came with the app cannot make this clip. Reinstalling the app should fix it.']
  ];
  for (const [code, re, message] of rules) if (re.test(t)) return { code, message };
  const last = t.trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
  const clean = last.replace(/^\[[^\]]*\]\s*/, '').replace(/[.\s]+$/, '').slice(0, 160);
  return { code: 'failed', message: clean ? 'The clip could not be made: ' + clean + '.' : 'The clip could not be made.' };
}

export interface CutJob {
  id: string;
  src: string;
  start: number;
  end: number;
  name: string;
  /** the folder the clip is saved straight into */
  outDir: string;
  rotation?: number;
  edit?: ClipEdit | null;
  quick?: boolean;
  /** names already used, beyond files in outDir (the Systems folder: names are global) */
  taken?: (file: string) => boolean;
}

export type CutResult = { ok: true; path: string; bytes: number } | { ok: false; error: { code: string; message: string; detail?: string } };

/* One cut at a time; "Save all" is a loop of them in the window. */
/*
 * Moves the finished .part to its name. A sync client or virus scanner often holds a file
 * just written for a moment (EPERM/EBUSY on Windows), so the move is tried again for a
 * while, then as a copy, before minutes of encoding are given up.
 */
export async function settle(part: string, target: string, waits = [100, 250, 500, 1000, 2000, 4000]): Promise<boolean> {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(part, target);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(code) || i >= waits.length) break;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
  try {
    fs.copyFileSync(part, target, fs.constants.COPYFILE_EXCL);
  } catch {
    return false;
  }
  try {
    fs.unlinkSync(part);
  } catch {
    /* the clip is saved; the leftover .part goes when the holder lets go, or by hand */
  }
  return true;
}

export function createCutter(opts: { tools: Tools; onProgress?: (p: { id: string; phase: string; percent: number }) => void; freeBytes?: (dir: string) => number | null }) {
  const onProgress = opts.onProgress ?? (() => {});
  const freeBytes = opts.freeBytes ?? freeBytesOf;
  let active: Handle | null = null;
  const fail = (code: string, message: string): CutResult => ({ ok: false, error: { code, message } });

  async function cut(o: CutJob): Promise<CutResult> {
    if (active) return fail('busy', 'A clip is already being made.');
    const start = Number(o.start);
    const end = Number(o.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return fail('range', 'The clip needs an end that comes after its start.');
    if (end - start > 8 * 3600) return fail('range', 'That clip is longer than eight hours.');
    if (typeof o.src !== 'string' || !path.isAbsolute(o.src)) return fail('source', 'The video file could not be found.');
    let st: fs.Stats | null;
    try {
      st = fs.statSync(o.src);
    } catch {
      st = null;
    }
    if (!st?.isFile()) return fail('source', 'The video file could not be found. If it is on a drive or a network share, check that it is connected.');
    const ff = opts.tools.find('ffmpeg');
    if (!ff) return fail('tools', 'The video tool that cuts clips is not installed.');
    if (typeof o.outDir !== 'string' || !path.isAbsolute(o.outDir)) return fail('folder', 'Choose a folder to save clips into.');
    try {
      fs.mkdirSync(o.outDir, { recursive: true });
    } catch {
      return fail('folder', 'That folder cannot be created: ' + o.outDir);
    }
    const len = end - start;
    const free = freeBytes(o.outDir);
    if (free !== null && free < 60 * 1048576 * Math.max(1, len / 60) + 50 * 1048576) return fail('space', 'There is not enough space on that drive.');

    const taken = (f: string): boolean => fs.existsSync(f) || fs.existsSync(f + '.part') || !!o.taken?.(f);
    const base = safeClipName(o.name);
    const final = uniquePath(o.outDir, base, '.mp4', taken);
    const part = final + '.part';
    const edit = normaliseEdit(o.edit);
    const args = buildClipArgs({ src: o.src, start, end, out: part, rotation: o.rotation, quick: !!o.quick, edit });
    const outLen = len / (edit?.speed ?? 1);
    let lastSent = 0;
    let encoded = 0;
    let frames = 0;
    let reported = false;
    const send = (percent: number, force = false): void => {
      const now = Date.now();
      if (!force && now - lastSent < 150) return;
      lastSent = now;
      onProgress({ id: o.id, phase: 'cutting', percent });
    };
    const r = await launch(ff, args, {
      cwd: o.outDir,
      onStart(h) {
        active = h;
        send(0, true);
      },
      onLine(line) {
        const p = parseClipProgress(line);
        if (p || /^out_time=/.test(line.trim())) reported = true;
        if (p?.frame !== undefined) frames = Math.max(frames, p.frame);
        if (p?.time !== undefined) {
          encoded = Math.max(encoded, p.time);
          send(Math.max(0, Math.min(99, (p.time / outLen) * 100)));
        }
      }
    });
    active = null;
    const discard = (): void => {
      try {
        fs.unlinkSync(part);
      } catch {
        /* nothing there */
      }
    };
    if (r.cancelled) {
      discard();
      return fail('cancelled', 'Cancelled.');
    }
    if (r.code !== 0) {
      discard();
      return { ok: false, error: { ...classifyClipError(r.stderr), detail: lastLines(r.stderr) } };
    }
    let size = 0;
    try {
      size = fs.statSync(part).size;
    } catch {
      /* none */
    }
    if (looksEmpty({ size, reported, frames, encoded })) {
      discard();
      return fail('empty', 'There is nothing in the video at that point, so no clip was made.');
    }
    /* the name was free when this started; make sure it still is */
    const target = fs.existsSync(final) || o.taken?.(final) ? uniquePath(o.outDir, base, '.mp4', taken) : final;
    if (!(await settle(part, target))) {
      discard();
      return fail('denied', 'The clip could not be saved to that folder.');
    }
    onProgress({ id: o.id, phase: 'done', percent: 100 });
    return { ok: true, path: target, bytes: size };
  }

  return { cut, cancel: () => active?.cancel(), isBusy: () => !!active };
}
