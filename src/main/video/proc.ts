/*
 * Running the bundled video tools, from Video Notes' proc.js. Shared by the downloader
 * and the clip cutter: start a program with no shell, read its output as it arrives, and
 * on Cancel or on quit stop the program and everything it started.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';

export interface Command {
  exe: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface Handle {
  child: ChildProcess;
  cancelled: boolean;
  timedOut: boolean;
  cancel(): void;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  cancelled: boolean;
  timedOut: boolean;
}

/* yt-dlp starts ffmpeg, and on Windows killing the parent leaves the child running */
export function killTree(child: ChildProcess | null | undefined): void {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } catch {
      /* gone already */
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* gone already */
    }
  }
}

/* Runs `cmd` with `args` after its own and resolves when it has closed. Never rejects:
   a program that cannot start resolves with code -1 and the reason in stderr. */
export function launch(
  cmd: Command,
  args: string[],
  o: { cwd?: string; onStart?: (h: Handle) => void; onLine?: (line: string) => void; keepStdout?: boolean; timeoutMs?: number } = {}
): Promise<RunResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(cmd.exe, (cmd.args ?? []).concat(args), {
        cwd: o.cwd || undefined,
        env: { ...process.env, ...(cmd.env ?? {}) },
        windowsHide: true,
        shell: false,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String((e as Error)?.message || e), cancelled: false, timedOut: false });
      return;
    }
    let out = '';
    let err = '';
    let carry = '';
    const handle: Handle = {
      child,
      cancelled: false,
      timedOut: false,
      cancel() {
        this.cancelled = true;
        killTree(child);
      }
    };
    o.onStart?.(handle);
    child.stdout?.on('data', (b: Buffer) => {
      const s = b.toString('utf8');
      if (o.keepStdout) out += s;
      if (o.onLine) {
        carry += s;
        const lines = carry.split(/\r?\n/);
        carry = lines.pop() ?? '';
        lines.forEach((l) => o.onLine!(l));
      }
    });
    child.stderr?.on('data', (b: Buffer) => {
      err = (err + b.toString('utf8')).slice(-8000);
    });
    child.on('error', (e) => {
      err += String(e?.message || e);
    });
    let timer: NodeJS.Timeout | null = null;
    if (o.timeoutMs) {
      timer = setTimeout(() => {
        handle.timedOut = true;
        handle.cancelled = true;
        killTree(child);
      }, o.timeoutMs);
    }
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (o.onLine && carry) o.onLine(carry);
      resolve({ code: code === null ? -1 : code, stdout: out, stderr: err, cancelled: handle.cancelled && !handle.timedOut, timedOut: handle.timedOut });
    });
  });
}

/** free space on the drive that holds `dir`, in bytes, or null when it cannot be told */
export function freeBytesOf(dir: string): number | null {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}
