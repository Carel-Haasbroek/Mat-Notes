/*
 * Downloading a YouTube video with yt-dlp, from Video Notes' ytdl.js.
 *
 * Everything that touches a string from the window is a plain function at the top, so it
 * can be tested without a network: the only thing allowed through is an 11-character
 * video id, which this file turns back into a URL itself. There is never a shell, and the
 * URL follows a `--` so nothing in it can be read as an option.
 *
 * Finished videos only: a stream that is live, or has not started, is refused.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { freeBytesOf, launch, type Handle } from './proc.ts';
import type { Tools } from './tools.ts';

/* the last lines a program printed, for the error log */
const lastLines = (text: string): string => text.split(/\r?\n/).filter((l) => l.trim()).slice(-12).join('\n');

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export interface VideoError {
  code: string;
  message: string;
  /** the last lines the program printed, for the error log */
  detail?: string;
}

export interface ProbeInfo {
  id: string;
  title: string;
  channel: string;
  duration: number;
  liveStatus: string;
  heights: number[];
  bytes: Record<number, number>;
}

export interface DownloadProgress {
  id: string;
  phase: string;
  stream: number;
  percent?: number | null;
  downloaded?: number | null;
  total?: number | null;
  speed?: number | null;
  eta?: number | null;
}

/** A link, or a bare id, to the id inside it; null for anything else. This is the gate. */
export function parseVideoId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const str = input.trim();
  if (ID_RE.test(str)) return str;
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(str) ? str : 'https://' + str);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname)?.[1] ?? null;
  }
  return id && ID_RE.test(id) ? id : null;
}

export function videoUrl(id: string): string {
  if (!ID_RE.test(String(id))) throw new Error('not a video id');
  return 'https://www.youtube.com/watch?v=' + id;
}

export const HEIGHTS = [1080, 720, 480];

/* Best picture up to `height`, preferring H.264 + AAC so it plays everywhere and merges
   into an mp4 without re-encoding; falling back to whatever is best. */
export function formatFor(height: number): string {
  const h = HEIGHTS.includes(height) ? height : 1080;
  return `bv*[height<=${h}][vcodec^=avc1]+ba[acodec^=mp4a]/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
}

/* no config file, no plugin folder, one video and never a playlist */
const BASE = ['--ignore-config', '--no-plugin-dirs', '--no-playlist'];

export function buildProbeArgs(id: string, runtimeArgs: string[] = []): string[] {
  return BASE.concat(['--skip-download', '-J'], runtimeArgs, ['--', videoUrl(id)]);
}

/* The folder is the working directory, not part of the output template: a folder named
   "50%" would otherwise be read as template syntax. */
export function buildDownloadArgs(o: { id: string; height: number; ffmpegDir?: string | null; runtimeArgs?: string[] }): string[] {
  const args = BASE.concat([
    '--newline',
    '--progress',
    '--progress-template',
    'download:[vn] %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s',
    /* --print below makes yt-dlp quiet, so its "[Merger]" line never comes; progress lines
       still do, and a postprocess one says when joining picture and sound begins */
    '--progress-template',
    'postprocess:[vnpp] %(progress.status)s %(progress.postprocessor)s',
    '--print',
    'after_move:vn-file:%(filepath)s',
    '--windows-filenames',
    '--trim-filenames',
    '150',
    '-f',
    formatFor(o.height),
    '--merge-output-format',
    'mp4/mkv',
    '-o',
    '%(title).100B [%(id)s].%(ext)s'
  ]);
  if (o.ffmpegDir) args.push('--ffmpeg-location', o.ffmpegDir);
  return args.concat(o.runtimeArgs ?? [], ['--', videoUrl(o.id)]);
}

const num = (s: string | undefined): number | null => {
  const n = parseFloat(String(s));
  return Number.isFinite(n) ? n : null;
};

/** "[vn] 1048576 52428800 NA 2097152.5 25" -> numbers; null for any other line */
export function parseProgress(line: string): Omit<DownloadProgress, 'id' | 'phase' | 'stream'> | null {
  const m = /^\[vn\]\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(String(line || '').trim());
  if (!m) return null;
  const downloaded = num(m[1]);
  const total = num(m[2]) || num(m[3]);
  return {
    downloaded,
    total,
    percent: downloaded !== null && total ? Math.max(0, Math.min(100, (downloaded / total) * 100)) : null,
    speed: num(m[4]),
    eta: num(m[5])
  };
}

/** What yt-dlp said, in words a coach can act on. More specific sentences first. */
export function classifyError(text: string): VideoError {
  const t = String(text || '');
  const rules: [string, RegExp, string][] = [
    ['age', /age.restricted|confirm your age|inappropriate for some users/i, 'That video is age-restricted, and downloading it needs a signed-in account, which this app does not use.'],
    ['bot', /not a bot/i, 'YouTube is asking this app to prove it is not a robot, which it cannot do. Try again later, or use Update downloader.'],
    ['private', /private video/i, 'That video is private.'],
    ['members', /members.only|join this channel/i, 'That video is for channel members only.'],
    ['region', /not made this video available in your country|blocked it in your country|not available in your country/i, 'That video is not available in your region.'],
    ['upcoming', /premieres in|will begin in|live event will begin|is upcoming/i, 'That stream has not started yet. Try again once it has finished.'],
    ['live', /is live|live stream recording is not|currently live/i, 'That stream is live right now. Download it once it has ended.'],
    ['unavailable', /video unavailable|this video is not available|has been removed|no longer available|does not exist/i, 'That video is not available any more.'],
    ['space', /no space left|ENOSPC|disk is full|not enough space/i, 'There is not enough space on that drive.'],
    ['ffmpeg', /ffmpeg.*(not found|not installed)|ffprobe.*not found|Postprocessing.*error/i, 'The video tool that joins picture and sound did not run. Reinstalling the app should fix it.'],
    ['network', /getaddrinfo|temporary failure in name|timed out|connection (reset|refused|aborted)|network is unreachable|Unable to connect|URLError|SSL/i, 'Could not reach YouTube. Check the internet connection and try again.'],
    ['extractor', /HTTP Error 403|requested format is not available|n challenge|signature solving|nsig|js runtime|unable to extract/i, 'YouTube changed something this version of the downloader does not understand yet. Use Update downloader.']
  ];
  for (const [code, re, message] of rules) if (re.test(t)) return { code, message };
  const last = (t.trim().split(/\r?\n/).filter(Boolean).pop() ?? '').replace(/^ERROR:\s*/i, '').trim().slice(0, 200);
  return { code: 'failed', message: last ? 'The download failed: ' + last.replace(/[.\s]+$/, '') + '.' : 'The download failed.' };
}

interface Format {
  vcodec?: string;
  acodec?: string;
  height?: number;
  filesize?: number;
  filesize_approx?: number;
}

/* The few facts of `yt-dlp -J` the app uses, with the likely size at each quality. */
export function summarize(json: Record<string, unknown> | null): ProbeInfo {
  const j = json ?? {};
  const formats = (Array.isArray(j.formats) ? j.formats : []) as Format[];
  const video = formats.filter((f) => f && f.vcodec && f.vcodec !== 'none' && f.height);
  const audio = formats.filter((f) => f && f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'));
  const size = (f: Format | null): number => (f && (f.filesize || f.filesize_approx)) || 0;
  const bestAudio = audio.reduce<Format | null>((a, f) => (size(f) > size(a) ? f : a), null);
  const heights = Array.from(new Set(video.map((f) => f.height!))).sort((a, b) => b - a);
  const bytes: Record<number, number> = {};
  for (const h of HEIGHTS) {
    const pick = video.filter((f) => f.height! <= h).reduce<Format | null>((a, f) => (size(f) > size(a) ? f : a), null);
    bytes[h] = size(pick) + size(bestAudio);
  }
  return {
    id: String(j.id ?? ''),
    title: String(j.title ?? ''),
    channel: String(j.channel ?? j.uploader ?? ''),
    duration: Number(j.duration) || 0,
    liveStatus: String(j.live_status ?? (j.is_live ? 'is_live' : 'not_live')),
    heights,
    bytes
  };
}

export type Probed = { ok: true; info: ProbeInfo } | { ok: false; info?: ProbeInfo; error: VideoError };
export type Downloaded = { ok: true; path: string } | { ok: false; error: VideoError };

/* One download at a time: a second would only fight the first for the connection. */
export function createDownloader(opts: { tools: Tools; onProgress?: (p: DownloadProgress) => void; freeBytes?: (dir: string) => number | null }) {
  const { tools } = opts;
  const onProgress = opts.onProgress ?? (() => {});
  const freeBytes = opts.freeBytes ?? freeBytesOf;
  let active: Handle | null = null;

  function command() {
    const c = tools.ytdlpCommand();
    if (!c) return null;
    const ff = tools.find('ffmpeg');
    return { ...c, ffmpegDir: ff ? ff.dir : null };
  }

  async function probe(input: unknown): Promise<Probed> {
    const id = parseVideoId(input);
    if (!id) return { ok: false, error: { code: 'link', message: 'That does not look like a YouTube link.' } };
    const cmd = command();
    if (!cmd) return { ok: false, error: { code: 'tools', message: 'The video downloader is not installed.' } };
    const r = await launch(cmd, buildProbeArgs(id, cmd.runtimeArgs), { keepStdout: true, timeoutMs: 90000 });
    if (r.timedOut) return { ok: false, error: { code: 'network', message: 'YouTube did not answer in time. Check the internet connection and try again.' } };
    if (r.code !== 0) return { ok: false, error: { ...classifyError(r.stderr), detail: lastLines(r.stderr) } };
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(r.stdout) as Record<string, unknown>;
    } catch {
      return { ok: false, error: { code: 'failed', message: 'Could not read what YouTube returned.' } };
    }
    const info = summarize(json);
    info.id = info.id || id;
    if (info.liveStatus === 'is_live' || info.liveStatus === 'is_upcoming') {
      return { ok: false, info, error: classifyError(info.liveStatus === 'is_live' ? 'is live' : 'is upcoming') };
    }
    if (info.liveStatus === 'post_live') {
      return { ok: false, info, error: { code: 'processing', message: 'That stream has just ended and YouTube is still processing the recording. Try again in a little while.' } };
    }
    return { ok: true, info };
  }

  async function start(input: unknown, o: { dir: string; height: number; expectedBytes?: number }): Promise<Downloaded> {
    const id = parseVideoId(input);
    if (!id) return { ok: false, error: { code: 'link', message: 'That does not look like a YouTube link.' } };
    if (active) return { ok: false, error: { code: 'busy', message: 'A download is already running.' } };
    const cmd = command();
    if (!cmd) return { ok: false, error: { code: 'tools', message: 'The video downloader is not installed.' } };
    if (!cmd.ffmpegDir) return { ok: false, error: { code: 'tools', message: 'The video tool that joins picture and sound is not installed.' } };
    const dir = o.dir;
    if (!dir || !path.isAbsolute(dir)) return { ok: false, error: { code: 'folder', message: 'Choose a folder to save into.' } };
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      return { ok: false, error: { code: 'folder', message: 'That folder cannot be created: ' + dir } };
    }
    if (o.expectedBytes) {
      const free = freeBytes(dir);
      if (free !== null && free < o.expectedBytes * 1.15 + 50 * 1048576) return { ok: false, error: { code: 'space', message: 'There is not enough space on that drive.' } };
    }
    const args = buildDownloadArgs({ id, height: o.height, ffmpegDir: cmd.ffmpegDir, runtimeArgs: cmd.runtimeArgs });
    let finalPath: string | null = null;
    let stream = 0;
    let phase = 'starting';
    let lastSent = 0;
    const seen = new Set(fs.readdirSync(dir));
    const send = (p: Partial<DownloadProgress>, force = false): void => {
      const now = Date.now();
      if (!force && now - lastSent < 200) return;
      lastSent = now;
      onProgress({ id, phase, stream, ...p });
    };
    const r = await launch(cmd, args, {
      cwd: dir,
      onStart(h) {
        active = h;
        send({}, true);
      },
      onLine(line) {
        const p = parseProgress(line);
        if (p) {
          phase = 'downloading';
          send(p);
          return;
        }
        if (line.startsWith('vn-file:')) {
          finalPath = line.slice('vn-file:'.length).trim();
          return;
        }
        if (/^\[download\]\s+Destination:/i.test(line)) {
          stream++;
          phase = 'downloading';
          send({ percent: 0 }, true);
          return;
        }
        if (/^\[vnpp\]\s+(started|processing)\b/i.test(line) || /^\[Merger\]|^\[VideoRemuxer\]|^\[ExtractAudio\]/i.test(line)) {
          phase = 'merging';
          send({}, true);
        }
      }
    });
    active = null;
    if (r.cancelled) return { ok: false, error: { code: 'cancelled', message: 'Cancelled.' } };
    if (r.code !== 0) return { ok: false, error: { ...classifyError(r.stderr || r.stdout), detail: lastLines(r.stderr || r.stdout) } };
    /* the newest file in the folder carrying this video's id, if yt-dlp didn't say */
    if (!finalPath || !fs.existsSync(finalPath)) {
      finalPath = null;
      let best = 0;
      for (const n of fs.readdirSync(dir)) {
        if (!n.includes('[' + id + ']') || /\.(part|ytdl|tmp)$/i.test(n)) continue;
        const full = path.join(dir, n);
        let st: fs.Stats;
        try {
          st = fs.statSync(full);
        } catch {
          continue;
        }
        if (!st.isFile()) continue;
        if (!seen.has(n) || st.mtimeMs > best) {
          best = st.mtimeMs;
          finalPath = full;
        }
      }
    }
    if (!finalPath) return { ok: false, error: { code: 'failed', message: 'The download finished but the file could not be found.' } };
    phase = 'done';
    send({ percent: 100 }, true);
    return { ok: true, path: finalPath };
  }

  return {
    probe,
    start,
    cancel: () => active?.cancel(),
    isBusy: () => !!active
  };
}
