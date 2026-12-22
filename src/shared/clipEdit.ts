/*
 * What can be done to a clip, and the geometry behind it. Ported from Video Notes'
 * clipedit.js, unchanged in what it stores, so a clip edited in either app reads the same.
 *
 * No window and no Node in here: the window draws its preview from it, the main process
 * builds ffmpeg's command from it, and the tests hold the two against each other.
 *
 * An edit is a small plain object, every field optional, nothing at all meaning "as filmed":
 *
 *   turn    90, 180 or 270 - how far the picture is turned clockwise, ON TOP of how the
 *           session already shows it
 *   mirror  true - left and right swapped, after the turn
 *   crop    { x, y, w, h }, each 0..1 - the part of the picture to keep, measured on the
 *           picture as it looks AFTER turning and mirroring
 *   speed   0.25 .. 4 - 1 is as filmed, 0.5 is slow motion
 *   mute    true - no sound
 *
 * "Flip" (top and bottom swapped) is not a field: a flip is a mirror plus a half turn, so
 * it is stored that way, and every picture has exactly one stored form.
 */

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ClipEdit {
  turn?: number;
  mirror?: boolean;
  crop?: Crop;
  speed?: number;
  mute?: boolean;
}

export type Turn = 'right' | 'left' | 'mirror' | 'flip';

export const MIN_SIDE = 0.05;
const SPEED_MIN = 0.25;
const SPEED_MAX = 4;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2];
export const ASPECTS: readonly { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 }
];

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round4 = (v: number): number => Math.round(v * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const quarter = (deg: number): number => (((Math.round(deg / 90) * 90) % 360) + 360) % 360;

export function normaliseCrop(c: unknown): Crop | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  let x = num(o.x);
  let y = num(o.y);
  let w = num(o.w);
  let h = num(o.h);
  if (x === null || y === null || w === null || h === null) return null;
  w = round4(clamp(w, MIN_SIDE, 1));
  h = round4(clamp(h, MIN_SIDE, 1));
  x = round4(clamp(x, 0, 1 - w));
  y = round4(clamp(y, 0, 1 - h));
  if (w >= 0.995 && h >= 0.995) return null; /* all of the picture is no crop at all */
  return { x, y, w, h };
}

/* Whatever was handed in becomes either a clean edit or null. Clean means every field is
   in range and a field that changes nothing is absent, so equal-looking edits are equal. */
export function normaliseEdit(raw: unknown): ClipEdit | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  let turn = num(o.turn) === null ? 0 : quarter(o.turn as number);
  let mirror = o.mirror === true;
  if (o.flip === true) {
    mirror = !mirror;
    turn = quarter(turn + 180);
  }
  const out: ClipEdit = {};
  if (turn) out.turn = turn;
  if (mirror) out.mirror = true;
  const crop = normaliseCrop(o.crop);
  if (crop) out.crop = crop;
  let s = num(o.speed);
  if (s !== null) {
    s = Math.round(clamp(s, SPEED_MIN, SPEED_MAX) * 100) / 100;
    if (Math.abs(s - 1) > 0.001) out.speed = s;
  }
  if (o.mute === true) out.mute = true;
  return out.turn || out.mirror || out.crop || out.speed || out.mute ? out : null;
}

export const hasEdit = (raw: unknown): boolean => !!normaliseEdit(raw);

/* a short text, the same for the same edit: what tells a saved file it no longer matches */
export function editKey(raw: unknown): string {
  const e = normaliseEdit(raw);
  if (!e) return '';
  const p: string[] = [];
  if (e.turn) p.push('t' + e.turn);
  if (e.mirror) p.push('m');
  if (e.crop) p.push('c' + [e.crop.x, e.crop.y, e.crop.w, e.crop.h].join(','));
  if (e.speed) p.push('s' + e.speed);
  if (e.mute) p.push('x');
  return p.join(' ');
}

/* where a box goes when the picture under it is turned or flipped */
export function turnBox(b: Crop, dir: 1 | -1): Crop {
  return dir > 0 ? { x: round4(1 - b.y - b.h), y: b.x, w: b.h, h: b.w } : { x: b.y, y: round4(1 - b.x - b.w), w: b.h, h: b.w };
}
export const mirrorBox = (b: Crop): Crop => ({ x: round4(1 - b.x - b.w), y: b.y, w: b.w, h: b.h });
export const flipBox = (b: Crop): Crop => ({ x: b.x, y: round4(1 - b.y - b.h), w: b.w, h: b.h });

/* One press of a button, acting on the picture as it looks now. The stored form is "turn,
   then mirror", so after a mirror a clockwise turn on screen is a counter-clockwise one. */
export function act(raw: unknown, what: Turn): ClipEdit | null {
  const e = normaliseEdit(raw) ?? {};
  let turn = e.turn ?? 0;
  let mirror = !!e.mirror;
  let crop: Crop | null = e.crop ?? null;
  if (what === 'right') {
    turn += mirror ? -90 : 90;
    crop = crop && turnBox(crop, 1);
  } else if (what === 'left') {
    turn += mirror ? 90 : -90;
    crop = crop && turnBox(crop, -1);
  } else if (what === 'mirror') {
    mirror = !mirror;
    crop = crop && mirrorBox(crop);
  } else if (what === 'flip') {
    mirror = !mirror;
    turn += 180;
    crop = crop && flipBox(crop);
  }
  return normaliseEdit({ turn, mirror, crop, speed: e.speed, mute: e.mute });
}

export function withCrop(raw: unknown, crop: Crop | null): ClipEdit | null {
  const e = normaliseEdit(raw) ?? {};
  return normaliseEdit({ ...e, crop });
}
export function withSpeed(raw: unknown, speed: number): ClipEdit | null {
  const e = normaliseEdit(raw) ?? {};
  return normaliseEdit({ ...e, speed });
}
export function withMute(raw: unknown, mute: boolean): ClipEdit | null {
  const e = normaliseEdit(raw) ?? {};
  return normaliseEdit({ ...e, mute: !!mute });
}

/* how far the picture is turned in all: the way the session shows it, plus the clip's own */
export function totalTurn(sessionRotation: number, raw: unknown): number {
  const e = normaliseEdit(raw);
  return quarter((Number(sessionRotation) || 0) + (e?.turn ?? 0));
}

/* the size of the picture once turned: a quarter turn swaps the sides */
export function orientedSize(w: number, h: number, turn: number): { w: number; h: number } {
  const t = quarter(turn);
  return t === 90 || t === 270 ? { w: h, h: w } : { w, h };
}

export const speedText = (s: number): string => String(Math.round(s * 100) / 100) + '×';

/* the edit in words; empty when there is none */
export function summaryOf(raw: unknown): string[] {
  const e = normaliseEdit(raw);
  const out: string[] = [];
  if (!e) return out;
  const t = e.turn ?? 0;
  if (e.mirror) {
    if (t === 0) out.push('Mirrored');
    else if (t === 180) out.push('Flipped');
    else out.push('Mirrored, turned ' + (t === 90 ? 'right' : 'left'));
  } else if (t) {
    out.push(t === 180 ? 'Turned 180°' : 'Turned ' + (t === 90 ? 'right' : 'left'));
  }
  if (e.crop) out.push('Cropped');
  if (e.speed) out.push(speedText(e.speed) + ' speed');
  if (e.mute) out.push('No sound');
  return out;
}

/* The biggest box of a shape (width over height, in pixels) that fits a W x H picture,
   centred on (cx, cy) as far as it can be; drawn a little smaller if it would fill it. */
export function boxForRatio(ratio: number, W: number, H: number, cx = 0.5, cy = 0.5): Crop {
  let bw: number;
  let bh: number;
  if (W / H >= ratio) {
    bh = H;
    bw = H * ratio;
  } else {
    bw = W;
    bh = W / ratio;
  }
  let w = bw / W;
  let h = bh / H;
  if (w > 0.995 && h > 0.995) {
    w *= 0.85;
    h *= 0.85;
  }
  return { x: round4(clamp(cx - w / 2, 0, 1 - w)), y: round4(clamp(cy - h / 2, 0, 1 - h)), w: round4(w), h: round4(h) };
}

export function moveBox(b: Crop, dx: number, dy: number): Crop {
  return { x: round4(clamp(b.x + dx, 0, 1 - b.w)), y: round4(clamp(b.y + dy, 0, 1 - b.h)), w: b.w, h: b.h };
}

/* Drag one handle of a box to the pointer (0..1). A corner can hold the box's shape
   (`ratio`, width over height in pixels): the opposite corner stays put. */
export function resizeBox(b: Crop, handle: string, px: number, py: number, ratio: number | null, W: number, H: number): Crop {
  let x1 = b.x;
  let y1 = b.y;
  let x2 = b.x + b.w;
  let y2 = b.y + b.h;
  px = clamp(px, 0, 1);
  py = clamp(py, 0, 1);
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  if (ratio && handle.length === 2) {
    const ax = west ? x2 : x1;
    const ay = north ? y2 : y1;
    const dx = west ? -1 : 1;
    const dy = north ? -1 : 1;
    const k = W / (ratio * H); /* height = width * k */
    let w = Math.max(Math.max(MIN_SIDE, (px - ax) * dx), Math.max(MIN_SIDE, (py - ay) * dy) / k);
    w = Math.min(w, dx > 0 ? 1 - ax : ax, (dy > 0 ? 1 - ay : ay) / k);
    w = Math.max(w, MIN_SIDE);
    const h = w * k;
    x1 = dx > 0 ? ax : ax - w;
    x2 = x1 + w;
    y1 = dy > 0 ? ay : ay - h;
    y2 = y1 + h;
  } else {
    if (west) x1 = Math.min(px, x2 - MIN_SIDE);
    if (east) x2 = Math.max(px, x1 + MIN_SIDE);
    if (north) y1 = Math.min(py, y2 - MIN_SIDE);
    if (south) y2 = Math.max(py, y1 + MIN_SIDE);
  }
  return { x: round4(clamp(x1, 0, 1)), y: round4(clamp(y1, 0, 1)), w: round4(Math.min(1, x2 - x1)), h: round4(Math.min(1, y2 - y1)) };
}
