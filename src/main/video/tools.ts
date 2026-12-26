/*
 * The programs Mat Notes ships with to download and cut video: yt-dlp (with QuickJS, the
 * small JavaScript engine it needs for YouTube) and ffmpeg. From Video Notes' tools.js.
 *
 * Found in the app's own folders and nowhere else. PATH is never consulted: the first
 * ffmpeg on a coach's PATH can be anything. Looked for, in order:
 *   <userData>/tools/        a yt-dlp the user updated
 *   <resources>/tools/       the copy inside the installed or portable app
 *   <project>/build/tools/   a run from source, after `npm run tools`
 *
 * A tool is {exe, args, env}: args go in front of whatever the caller passes. For the
 * real programs that is empty; it lets a test stand a script in for yt-dlp.
 */
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { launch, type Command } from './proc.ts';

const EXT = process.platform === 'win32' ? '.exe' : '';

export interface Tool extends Command {
  args: string[];
  env: Record<string, string>;
  dir: string;
}

export interface ToolStatus {
  ytdlp: { path: string; version: string; updated: boolean } | null;
  ffmpeg: { path: string; version: string } | null;
  ready: boolean;
}

interface ToolsConfig {
  jsRuntime?: { kind?: string; name?: string; file?: string };
}

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** "2025.10.22" or "2025.09.26.232815" -> a number that sorts */
export function versionNumber(v: string): number {
  const parts = String(v || '')
    .trim()
    .split('.')
    .map((x) => parseInt(x, 10));
  if (parts.length < 3 || parts.some((x) => !Number.isFinite(x))) return 0;
  return parts[0]! * 1e8 + parts[1]! * 1e6 + parts[2]! * 1e4 + (parts[3] || 0) / 1e6;
}

/** "ffmpeg version 6.1.1-essentials_build-www.gyan.dev Copyright ..." -> "6.1.1-essentials_build-www.gyan.dev" */
export function ffmpegVersion(text: string): string {
  return /ffmpeg version\s+(\S+)/i.exec(String(text || ''))?.[1] ?? '';
}

export interface ToolsOptions {
  userData?: string | null;
  resources?: string | null;
  packaged?: boolean;
  /** the project folder, for a run from source */
  project?: string | null;
  /** exact commands, for tests: { 'yt-dlp': {exe, args, env} } */
  fixed?: Partial<Record<'yt-dlp' | 'ffmpeg', Command>> | null;
  config?: ToolsConfig;
}

export class Tools {
  private versions = new Map<string, Promise<string>>();
  readonly config: ToolsConfig;
  private o: ToolsOptions;

  constructor(o: ToolsOptions) {
    this.o = o;
    this.config = o.config ?? readConfig(o.resources ?? null, o.packaged ? null : (o.project ?? null));
  }

  dirs(): string[] {
    const out: string[] = [];
    if (this.o.userData) out.push(path.join(this.o.userData, 'tools'));
    if (this.o.resources) out.push(path.join(this.o.resources, 'tools'));
    if (!this.o.packaged && this.o.project) out.push(path.join(this.o.project, 'build', 'tools'));
    return out;
  }

  /* an updated yt-dlp lives in the user's folder: the app's may be read-only */
  updatedDir(): string | null {
    return this.o.userData ? path.join(this.o.userData, 'tools') : null;
  }

  find(name: 'yt-dlp' | 'ffmpeg' | string): Tool | null {
    const f = this.o.fixed?.[name as 'yt-dlp'];
    if (f) return { args: [], env: {}, dir: path.dirname(f.exe), ...f } as Tool;
    for (const dir of this.dirs()) {
      const exe = path.join(dir, name + EXT);
      if (isFile(exe)) return { exe, args: [], env: {}, dir };
    }
    return null;
  }

  bundled(name: string): Tool | null {
    const skip = this.updatedDir();
    for (const dir of this.dirs()) {
      if (skip && dir === skip) continue;
      const exe = path.join(dir, name + EXT);
      if (isFile(exe)) return { exe, args: [], env: {}, dir };
    }
    return null;
  }

  /* Arguments that give yt-dlp the JavaScript engine this app shipped. --no-js-runtimes
     first, or a Deno on this PC's PATH would be preferred to it. */
  runtime(): { args: string[]; env: Record<string, string> } {
    const rt = this.config.jsRuntime ?? {};
    if (rt.kind === 'electron-node') return { args: ['--js-runtimes', 'node:' + process.execPath], env: { ELECTRON_RUN_AS_NODE: '1' } };
    if (rt.kind === 'bundled' && rt.file) {
      const exe = this.find(path.basename(rt.file, path.extname(rt.file)));
      if (exe) return { args: ['--no-js-runtimes', '--js-runtimes', (rt.name || 'quickjs') + ':' + exe.exe], env: {} };
    }
    return { args: [], env: {} };
  }

  ytdlpCommand(): (Tool & { runtimeArgs: string[] }) | null {
    const t = this.find('yt-dlp');
    if (!t) return null;
    /* a stand-in for tests brings its own engine, or needs none */
    const rt = this.o.fixed?.['yt-dlp'] ? { args: [], env: {} } : this.runtime();
    return { ...t, args: t.args.slice(), runtimeArgs: rt.args, env: { ...t.env, ...rt.env } };
  }

  version(name: 'yt-dlp' | 'ffmpeg'): Promise<string> {
    const had = this.versions.get(name);
    if (had) return had;
    const t = this.find(name);
    const p = t ? this.probe(name, t) : Promise.resolve('');
    this.versions.set(name, p);
    /* a probe that failed or timed out (a slow first start) is asked again next time */
    void p.then((v) => {
      if (!v && this.versions.get(name) === p) this.versions.delete(name);
    });
    return p;
  }

  private probe(name: string, t: Tool): Promise<string> {
    const arg = name === 'ffmpeg' ? ['-version'] : ['--version'];
    return new Promise((resolve) => {
      execFile(t.exe, t.args.concat(arg), { timeout: 15000, windowsHide: true, env: { ...process.env, ...t.env } }, (err, stdout) => {
        if (err) return resolve('');
        resolve(name === 'ffmpeg' ? ffmpegVersion(String(stdout)) : String(stdout).trim().split(/\r?\n/)[0] ?? '');
      });
    });
  }

  forgetVersions(): void {
    this.versions.clear();
  }

  /* An updated yt-dlp would overrule a newer one shipped with a later app version for
     ever, so at startup the older of the two is dropped. */
  async reconcile(): Promise<boolean> {
    const dir = this.updatedDir();
    if (!dir) return false;
    const mine = path.join(dir, 'yt-dlp' + EXT);
    const shipped = this.bundled('yt-dlp');
    if (!isFile(mine) || !shipped) return false;
    const [a, b] = await Promise.all([this.probe('yt-dlp', { exe: mine, args: [], env: {}, dir }), this.probe('yt-dlp', shipped)]);
    if (!a || !b || versionNumber(b) < versionNumber(a)) return false;
    try {
      fs.unlinkSync(mine);
    } catch {
      return false;
    }
    this.forgetVersions();
    return true;
  }

  /* Only when the person clicks Update: the shipped copy is copied into their folder and
     that copy updates itself, the way yt-dlp's Windows build is meant to be updated. */
  async updateYtdlp(): Promise<{ ok: boolean; message: string; status: ToolStatus }> {
    if (this.o.fixed?.['yt-dlp']) return { ok: false, message: 'The downloader cannot be updated in this mode.', status: await this.status() };
    const shipped = this.bundled('yt-dlp');
    const dir = this.updatedDir();
    if (!shipped || !dir) return { ok: false, message: 'The video downloader is not installed.', status: await this.status() };
    const mine = path.join(dir, 'yt-dlp' + EXT);
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (!isFile(mine)) fs.copyFileSync(shipped.exe, mine);
    } catch (e) {
      return { ok: false, message: 'The updated downloader could not be saved: ' + String((e as Error)?.message || e), status: await this.status() };
    }
    const r = await launch({ exe: mine, args: [], env: this.runtime().env }, ['-U'], { cwd: dir, keepStdout: true, timeoutMs: 180000 });
    this.forgetVersions();
    const text = (r.stdout + '\n' + r.stderr).trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
    if (r.timedOut) return { ok: false, message: 'The update took too long. Check the internet connection and try again.', status: await this.status() };
    if (r.code !== 0) return { ok: false, message: 'The update did not work: ' + text.replace(/^ERROR:\s*/i, '').slice(0, 200), status: await this.status() };
    return { ok: true, message: text.slice(0, 200) || 'Up to date.', status: await this.status() };
  }

  async status(): Promise<ToolStatus> {
    const y = this.find('yt-dlp');
    const f = this.find('ffmpeg');
    const [yv, fv] = await Promise.all([this.version('yt-dlp'), this.version('ffmpeg')]);
    const up = this.updatedDir();
    return {
      ytdlp: y ? { path: y.exe, version: yv, updated: !!(up && y.dir === up) } : null,
      ffmpeg: f ? { path: f.exe, version: fv } : null,
      ready: !!(y && f && yv && fv)
    };
  }
}

/* build/ is not part of the packaged app, so a build copies tools.json beside the tools */
function readConfig(resources: string | null, project: string | null): ToolsConfig {
  const spots: string[] = [];
  if (resources) spots.push(path.join(resources, 'tools', 'tools.json'));
  if (project) spots.push(path.join(project, 'build', 'tools.json'));
  for (const f of spots) {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8')) as ToolsConfig;
    } catch {
      /* try the next */
    }
  }
  return {};
}
