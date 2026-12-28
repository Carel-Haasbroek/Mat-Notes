/*
 * Two logs on this computer, in userData/logs, for when something goes wrong.
 *
 *   mat-notes.log           errors and warnings only, kept small.
 *   mat-notes-detailed.log  the same, each error with the last 10 things done before it
 *                           (clicks, tab changes, keys, jobs), meant to be sent in.
 *
 * The last 10 are kept in memory as they happen and written only when an error is,
 * so the files cost nothing until then. Nothing typed and no note is ever recorded:
 * a click is the button's test id or label, a key only a named shortcut. Paths are
 * cut short (the home folder as ~, a vault as <vault name>). Each file is capped and
 * rolls over to one older copy. Nothing is ever sent anywhere by the app.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export const CRUMBS = 10;
export const LOG_MAX = 512 * 1024;

export interface Crumb {
  at: number;
  what: string;
}

export class Log {
  readonly dir: string;
  readonly plain: string;
  readonly detailed: string;
  private crumbs: Crumb[] = [];
  /** folder → how it is written in the log, longest first */
  private shorten: [string, string][] = [];

  private readonly version: string;

  constructor(dir: string, version: string) {
    this.version = version;
    this.dir = dir;
    this.plain = path.join(dir, 'mat-notes.log');
    this.detailed = path.join(dir, 'mat-notes-detailed.log');
    this.places([]);
  }

  /** the vault folders, so their paths are written as <name> */
  places(vaults: { name: string; path: string }[]): void {
    const list: [string, string][] = vaults.map((v) => [v.path, '<' + v.name + '>']);
    list.push([os.homedir(), '~']);
    this.shorten = list.filter(([p]) => !!p).sort((a, b) => b[0].length - a[0].length);
  }

  /** text with this computer's folders cut short, either slash */
  redact(text: string): string {
    let out = text;
    for (const [p, as] of this.shorten) {
      for (const form of new Set([p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')])) {
        if (!form) continue;
        out = out.split(form).join(as);
        const lower = form.toLowerCase();
        /* Windows paths come in either case */
        let i = out.toLowerCase().indexOf(lower);
        while (i >= 0) {
          out = out.slice(0, i) + as + out.slice(i + form.length);
          i = out.toLowerCase().indexOf(lower, i + as.length);
        }
      }
    }
    return out;
  }

  /** something done: remembered, never written on its own */
  crumb(what: string, now = Date.now()): void {
    this.crumbs.push({ at: now, what: this.redact(String(what)).slice(0, 200) });
    if (this.crumbs.length > CRUMBS) this.crumbs.splice(0, this.crumbs.length - CRUMBS);
  }

  recent(): Crumb[] {
    return [...this.crumbs];
  }

  warn(message: string, now = Date.now()): void {
    this.write('WARN', message, '', now, false);
  }

  /** an error: into both logs, the detailed one with what led up to it */
  error(message: string, detail = '', now = Date.now()): void {
    this.write('ERROR', message, detail, now, true);
  }

  private write(level: string, message: string, detail: string, now: number, withCrumbs: boolean): void {
    const stamp = new Date(now).toISOString();
    const line = stamp + ' ' + level + ' ' + this.redact(message).replace(/\s+/g, ' ').slice(0, 2000) + '\n';
    let full = line;
    if (detail) full += this.redact(detail).slice(0, 8000).replace(/^/gm, '    ') + '\n';
    if (withCrumbs && this.crumbs.length) {
      full += '  the last ' + this.crumbs.length + ' things before it:\n';
      for (const c of this.crumbs) full += '    ' + new Date(c.at).toISOString().slice(11, 23) + '  ' + c.what + '\n';
    }
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      this.append(this.plain, line);
      this.append(this.detailed, full);
    } catch {
      /* a log that can't be written must never break the app */
    }
  }

  private append(file: string, text: string): void {
    try {
      if (fs.statSync(file).size + text.length > LOG_MAX) fs.renameSync(file, file + '.1');
    } catch {
      /* no file yet */
    }
    fs.appendFileSync(file, text, 'utf8');
  }

  /** The report to send in: a heading, then the newest part of the detailed log. */
  report(app: { platform: string; arch: string; electron: string }): string {
    let body = '';
    try {
      body = fs.readFileSync(this.detailed, 'utf8');
    } catch {
      body = '(no errors logged yet)\n';
    }
    if (body.length > 200_000) body = '…\n' + body.slice(-200_000);
    const head =
      'Mat Notes ' + this.version + ' problem report\n' +
      'Windows build: ' + os.release() + ' · ' + app.platform + ' ' + app.arch + ' · Electron ' + app.electron + '\n' +
      'Made ' + new Date().toISOString() + '. Paths are shortened; no notes or typed text are in it.\n\n';
    const now = this.crumbs.length ? '\nThe last ' + this.crumbs.length + ' things done in this run:\n' + this.crumbs.map((c) => '  ' + new Date(c.at).toISOString().slice(11, 23) + '  ' + c.what).join('\n') + '\n' : '';
    return head + body + now;
  }
}
