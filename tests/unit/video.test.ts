import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { act, editKey, normaliseEdit, summaryOf, withCrop, withSpeed } from '../../src/shared/clipEdit';
import { clipFromMarks, clipsRecord, cutSpec, parseClips, plainClip, trimClip, type Clip } from '../../src/shared/clips';
import type { Angle } from '../../src/shared/angles';
import { buildClipArgs, looksEmpty, safeClipName, tempoFilters, uniquePath, createCutter } from '../../src/main/video/clipExport';
import { buildDownloadArgs, classifyError, createDownloader, parseProgress, parseVideoId, summarize } from '../../src/main/video/ytdl';
import { Tools, versionNumber } from '../../src/main/video/tools';

const root = path.join(__dirname, '..', '..');
const tiny = path.join(root, 'tests', 'fixtures', 'tiny.mp4');
const temps: string[] = [];
const temp = (): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-video-'));
  temps.push(d);
  return d;
};
afterEach(() => {
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('clip edits', () => {
  it('stores every picture one way, and turning keeps the crop on the same part', () => {
    expect(normaliseEdit({})).toBeNull();
    expect(normaliseEdit({ turn: 360, speed: 1, mirror: false })).toBeNull();
    /* a flip is a mirror plus a half turn */
    expect(normaliseEdit({ flip: true })).toEqual({ turn: 180, mirror: true });
    expect(act(act(null, 'mirror'), 'mirror')).toBeNull();
    expect(act(null, 'right')).toEqual({ turn: 90 });
    /* after a mirror, a clockwise turn on screen is a counter-clockwise stored one */
    expect(act({ mirror: true }, 'right')).toEqual({ turn: 270, mirror: true });
    const cropped = withCrop(null, { x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(act(cropped, 'right')?.crop).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    expect(withCrop(null, { x: 0, y: 0, w: 1, h: 1 })).toBeNull();
    expect(withSpeed(null, 9)).toEqual({ speed: 4 });
    expect(summaryOf({ turn: 90, crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, speed: 0.5, mute: true })).toEqual(['Turned right', 'Cropped', '0.5× speed', 'No sound']);
    expect(editKey({ mute: true, turn: 90 })).toBe('t90 x');
  });
});

describe('clips', () => {
  it('are kept the way Video Notes keeps them, with the angle only when there is one', () => {
    const c = clipFromMarks(12.5, 3, 'main', 1000)!;
    expect(c).toMatchObject({ start: 3, end: 12.5, name: 'Clip 0:03–0:12', created: 1000 });
    expect(c.angle).toBeUndefined();
    expect(clipFromMarks(3, 3.05, 'main')).toBeNull();
    const fromAngle = clipFromMarks(1, 2, 'a1')!;
    expect(fromAngle.angle).toBe('a1');
    const stored: Clip = { ...c, edit: { speed: 1 } as never, updated: 5, by: 'joe', extra: 'kept' };
    expect(plainClip(stored)).toEqual({ id: c.id, name: c.name, start: 3, end: 12.5, created: 1000, extra: 'kept' });
    const back = parseClips(clipsRecord([fromAngle, c], ['gone']));
    expect(back.map((x) => x.start)).toEqual([1, 3]);
    expect(JSON.parse(clipsRecord([], ['gone'])).removed).toEqual({ clips: ['gone'] });
    expect(parseClips('nonsense')).toEqual([]);
    expect(trimClip(c, 'start', 20).start).toBe(12.4);
    expect(trimClip(c, 'end', 1).end).toBe(3.1);
  });

  it('are cut from the angle they were marked on, at that angle’s own time', () => {
    const angles: Angle[] = [
      { id: 'a1', label: 'Side', kind: 'file', filePath: 'C:\\v\\side.mp4', offset: 2.5, rotation: 90 },
      { id: 'y1', label: 'Web', kind: 'youtube', videoId: 'dQw4w9WgXcQ', offset: 0 }
    ];
    const main = { path: 'C:\\v\\main.mp4', rotation: 0 };
    const c: Clip = { id: 'c1', name: 'x', start: 10, end: 14 };
    expect(cutSpec(c, angles, main)).toEqual({ src: main.path, start: 10, end: 14, rotation: 0, angleLabel: 'Main video' });
    expect(cutSpec({ ...c, angle: 'a1' }, angles, main)).toEqual({ src: 'C:\\v\\side.mp4', start: 12.5, end: 16.5, rotation: 90, angleLabel: 'Side' });
    expect(cutSpec({ ...c, angle: 'y1' }, angles, main)).toBeNull();
    /* an angle that has been removed falls back to the main video */
    expect(cutSpec({ ...c, angle: 'gone' }, angles, main)?.src).toBe(main.path);
    expect(cutSpec(c, angles, null)).toBeNull();
  });
});

describe('the cutter', () => {
  it('builds the command the preview draws', () => {
    const quick = buildClipArgs({ src: 'in.mp4', start: 1, end: 3, out: 'o.mp4', quick: true });
    expect(quick).toContain('copy');
    const args = buildClipArgs({ src: 'in.mp4', start: 1, end: 3, out: 'o.mp4', rotation: 90, edit: { mirror: true, speed: 0.25, crop: { x: 0.1, y: 0, w: 0.5, h: 0.5 } } });
    const vf = args[args.indexOf('-vf') + 1]!;
    expect(vf).toBe('transpose=1,hflip,crop=w=trunc(iw*0.5/2)*2:h=trunc(ih*0.5/2)*2:x=trunc(iw*0.1/2)*2:y=trunc(ih*0/2)*2,scale=trunc(iw/2)*2:trunc(ih/2)*2,setpts=PTS/0.25');
    expect(args[args.indexOf('-af') + 1]).toBe('atempo=0.5,atempo=0.5');
    /* -t comes before -i, so it counts the source's seconds */
    expect(args.indexOf('-t')).toBeLessThan(args.indexOf('-i'));
    const muted = buildClipArgs({ src: 'in.mp4', start: 0, end: 1, out: 'o.mp4', edit: { mute: true } });
    expect(muted).not.toContain('0:a:0?');
    expect(tempoFilters(3)).toEqual(['atempo=2', 'atempo=1.5']);
    expect(safeClipName('Arm drag 12:03 / "x"')).toBe('Arm drag 12.03 x');
    expect(safeClipName('con')).toBe('_con');
    expect(looksEmpty({ size: 100, reported: true, frames: 0, encoded: 0 })).toBe(true);
    const d = temp();
    fs.writeFileSync(path.join(d, 'a.mp4'), '');
    expect(path.basename(uniquePath(d, 'a', '.mp4'))).toBe('a (2).mp4');
  });

  const tools = new Tools({ project: root });
  it.skipIf(!tools.find('ffmpeg'))('cuts a real clip, never over an existing file, and leaves the source alone', async () => {
    const d = temp();
    const before = fs.readFileSync(tiny);
    const seen: number[] = [];
    const cutter = createCutter({ tools, onProgress: (p) => seen.push(p.percent) });
    const job = { id: 'c1', src: tiny, start: 0.2, end: 0.8, name: 'Arm drag', outDir: d, edit: { turn: 90 } };
    const a = await cutter.cut(job);
    expect(a.ok).toBe(true);
    const b = await cutter.cut({ ...job, edit: null, quick: true });
    expect(b.ok && path.basename(b.path)).toBe('Arm drag (2).mp4');
    expect(fs.readdirSync(d).sort()).toEqual(['Arm drag (2).mp4', 'Arm drag.mp4']);
    expect(fs.readFileSync(tiny).equals(before)).toBe(true);
    expect(seen.at(-1)).toBe(100);
    const none = await cutter.cut({ ...job, start: 5, end: 4 });
    expect(none.ok).toBe(false);
    const gone = await cutter.cut({ ...job, src: path.join(d, 'nothing.mp4') });
    expect(!gone.ok && gone.error.code).toBe('source');
  }, 60000);
});

describe('the downloader', () => {
  it('lets only a video id through, and says what went wrong in plain words', () => {
    expect(parseVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5')).toBe('dQw4w9WgXcQ');
    expect(parseVideoId('youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseVideoId('https://youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseVideoId('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseVideoId('--exec calc')).toBeNull();
    const args = buildDownloadArgs({ id: 'dQw4w9WgXcQ', height: 720 });
    expect(args.slice(-2)).toEqual(['--', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
    expect(args).toContain('--ignore-config');
    /* quiet under --print, so merging is only seen through a postprocess progress line */
    expect(args).toContain('postprocess:[vnpp] %(progress.status)s %(progress.postprocessor)s');
    expect(parseProgress('[vn] 50 100 NA 10.5 3')).toMatchObject({ percent: 50, speed: 10.5, eta: 3 });
    expect(parseProgress('[download] 5%')).toBeNull();
    expect(classifyError('Sign in to confirm your age').code).toBe('age');
    expect(classifyError('Sign in to confirm you’re not a bot').code).toBe('bot');
    expect(classifyError('ERROR: something odd').message).toBe('The download failed: something odd.');
    const s = summarize({ id: 'x', title: 'T', duration: 60, formats: [{ height: 720, vcodec: 'avc1', acodec: 'none', filesize: 100 }, { vcodec: 'none', acodec: 'mp4a', filesize: 10 }] });
    expect(s.heights).toEqual([720]);
    expect(s.bytes[1080]).toBe(110);
    expect(versionNumber('2026.12.06')).toBeGreaterThan(versionNumber('2025.10.22'));
  });

  it('downloads with a stand-in for yt-dlp, and refuses a live stream', async () => {
    const d = temp();
    const fake = path.join(root, 'tests', 'fixtures', 'fake-ytdlp.cjs');
    const tools = new Tools({ project: root, fixed: { 'yt-dlp': { exe: process.execPath, args: [fake] }, ffmpeg: { exe: process.execPath } } });
    const phases: string[] = [];
    const dl = createDownloader({ tools, onProgress: (p) => phases.push(p.phase) });
    const probe = await dl.probe('https://youtu.be/dQw4w9WgXcQ');
    expect(probe.ok && probe.info.title).toBe('Sub Kings : 25 Dec / Final');
    const live = await dl.probe('LiveStream1');
    expect(!live.ok && live.error.code).toBe('live');
    const bad = await dl.probe('PrivateVid1');
    expect(!bad.ok && bad.error.code).toBe('private');
    const r = await dl.start('dQw4w9WgXcQ', { dir: d, height: 720 });
    expect(r.ok && path.basename(r.path)).toBe('Sub Kings - 25 Dec Final [dQw4w9WgXcQ].mp4');
    expect(phases).toContain('merging');
    expect(phases.at(-1)).toBe('done');
  }, 30000);
});
