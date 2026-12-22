import type { Note, Shape } from '@shared/notes';

/*
 * Drawing on a note's canvas: the shapes, a thumbnail when there is no frame to draw
 * on, and turning a pointer position into canvas space when the picture is rotated.
 * Ported from Video Notes, so a drawing made in either app looks the same in both.
 */

export function drawShape(c: CanvasRenderingContext2D, s: Shape): void {
  c.strokeStyle = s.color;
  c.fillStyle = s.color;
  c.lineWidth = s.size;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (s.tool === 'pen') {
    c.beginPath();
    s.points.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
    if (s.points.length === 1) c.lineTo(s.points[0]!.x + 0.1, s.points[0]!.y);
    c.stroke();
  } else if (s.tool === 'rect') {
    c.strokeRect(s.a.x, s.a.y, s.b.x - s.a.x, s.b.y - s.a.y);
  } else {
    const ang = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
    const head = Math.max(12, s.size * 4);
    c.beginPath();
    c.moveTo(s.a.x, s.a.y);
    c.lineTo(s.b.x, s.b.y);
    c.stroke();
    c.beginPath();
    c.moveTo(s.b.x, s.b.y);
    c.lineTo(s.b.x - head * Math.cos(ang - Math.PI / 7), s.b.y - head * Math.sin(ang - Math.PI / 7));
    c.lineTo(s.b.x - head * Math.cos(ang + Math.PI / 7), s.b.y - head * Math.sin(ang + Math.PI / 7));
    c.closePath();
    c.fill();
  }
}

/* Strokes on a flat dark card, for the notes list when there is no frame (YouTube).
   The card is saved inside the note and seen by other coaches, so its ground is fixed
   rather than themed. */
export function shapesThumb(list: Shape[], w: number, h: number): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#150f28';
  g.fillRect(0, 0, w, h);
  list.forEach((s) => drawShape(g, s));
  return c.toDataURL('image/jpeg', 0.72);
}

/* The canvas size for a picture: at most 960 wide, turned with the picture. */
export function canvasSize(aspect: { w: number; h: number } | null, rotation: number): { w: number; h: number } {
  let vw = aspect?.w || 960;
  let vh = aspect?.h || 540;
  if (rotation === 90 || rotation === 270) [vw, vh] = [vh, vw];
  const scale = Math.min(1, 960 / vw);
  return { w: Math.round(vw * scale), h: Math.round(vh * scale) };
}

/*
 * getBoundingClientRect on a rotated element gives the axis-aligned box, not the turned
 * frame, so at 90/270 the plain mapping puts strokes in the wrong place. Work from the
 * centre and undo the rotation.
 */
export function pointAt(canvas: HTMLCanvasElement, e: { clientX: number; clientY: number }, rotation: number): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  const dx = e.clientX - (r.left + r.width / 2);
  const dy = e.clientY - (r.top + r.height / 2);
  const rad = (-rotation * Math.PI) / 180;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  const quarter = rotation === 90 || rotation === 270;
  const boxW = quarter ? r.height : r.width;
  const boxH = quarter ? r.width : r.height;
  return { x: (lx + boxW / 2) * (canvas.width / boxW), y: (ly + boxH / 2) * (canvas.height / boxH) };
}

/* Image elements for notes' pictures, kept so a replay does not reload them. */
const images = new Map<string, HTMLImageElement>();
export function imageFor(src: string, onLoad: () => void): HTMLImageElement {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.onload = onLoad;
    img.src = src;
    images.set(src, img);
  }
  return img;
}

/*
 * One note over playback. Vector notes are drawn in place, scaled to the canvas; an old
 * transparent overlay sits in place the same way; a note with only a flattened picture
 * shows as a small inset in the corner, so the live video stays clear.
 */
export function paintNote(c: CanvasRenderingContext2D, n: Note, onLoad: () => void, colours: { field: string; accent: string }): void {
  const { width: W, height: H } = c.canvas;
  if (n.shapes?.length) {
    c.save();
    c.scale(W / (n.canvasW || 960), H / (n.canvasH || 540));
    n.shapes.forEach((s) => drawShape(c, s));
    c.restore();
    return;
  }
  if (n.overlayImage) {
    const rec = imageFor(n.overlayImage, onLoad);
    if (rec.complete && rec.naturalWidth) c.drawImage(rec, 0, 0, W, H);
    return;
  }
  if (!n.image) return;
  const img = imageFor(n.image, onLoad);
  if (!img.complete || !img.naturalWidth) return;
  const iw = Math.round(W * 0.28);
  const ih = Math.round(iw * (img.naturalHeight / img.naturalWidth));
  const x = W - iw - Math.round(W * 0.02);
  const y = H - ih - Math.round(H * 0.03);
  c.save();
  c.shadowColor = 'rgba(0,0,0,.65)';
  c.shadowBlur = 12;
  c.fillStyle = colours.field;
  c.fillRect(x - 3, y - 3, iw + 6, ih + 6);
  c.restore();
  c.drawImage(img, x, y, iw, ih);
  c.strokeStyle = colours.accent;
  c.lineWidth = 2;
  c.strokeRect(x - 2, y - 2, iw + 4, ih + 4);
}
