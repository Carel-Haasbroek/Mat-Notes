/*
 * A loopback HTTP server for the app itself and for video.
 *
 * Why HTTP rather than file:// - YouTube refuses to embed into a null origin (the
 * "error 153" the browser build hits), and http://127.0.0.1 gives it a real one.
 *
 * Why streaming rather than an object URL - a session's video can be several
 * gigabytes, and Range support is what makes seeking work at all.
 *
 * Ported from Video Notes' electron/server.js. One change: which app files may be
 * served is now the caller's to say (`isServable`, `index`), since Mat Notes serves its
 * built window from out/renderer rather than four fixed files.
 */
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg'
};

export interface ServerOptions {
  /** The folder app files are served from. */
  root: string;
  /** Says whether a path relative to root, with forward slashes, may be served. */
  isServable: (rel: string) => boolean;
  /** What "/" means. */
  index: string;
  /** A fixed port; 0 or absent lets the OS pick a free one. */
  port?: number;
}

export interface MediaServer {
  server: http.Server;
  /** Lets one file, chosen by the user, be streamed from /media. */
  allow(file: string): void;
  isAllowed(file: string): boolean;
  listen(): Promise<number>;
}

/** The servable rule for Mat Notes' built window: index.html and its hashed assets. */
export function rendererFiles(rel: string): boolean {
  if (rel === 'index.html') return true;
  return /^assets\/[A-Za-z0-9._-]+\.(js|css|svg|png|woff2)$/.test(rel);
}

export function createServer(opts: ServerOptions): MediaServer {
  const root = opts.root;
  /* Only paths the user has actually chosen may be read. Without this, any page
     loaded in the window could pull arbitrary files off the disk. */
  const allowed = new Set<string>();

  const server = http.createServer((req, res) => {
    let parsed: URL;
    try {
      parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }

    if (parsed.pathname === '/media') {
      serveMedia(req, res, parsed.searchParams.get('p'));
      return;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }
    serveStatic(res, pathname);
  });

  /* An explicit rule, not "anything under the app folder". URL normalisation already
     collapses "..", and the rule only ever matches plain names, so this is the guard. */
  function serveStatic(res: http.ServerResponse, pathname: string): void {
    const rel = !pathname || pathname === '/' ? opts.index : pathname.replace(/^\/+/, '');
    if (rel.includes('..') || rel.includes('\\') || !opts.isServable(rel)) {
      res.writeHead(404).end('not found');
      return;
    }
    const file = path.join(root, rel);
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(buf);
    });
  }

  function refuseRange(res: http.ServerResponse, size: number): void {
    res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
  }

  function serveMedia(req: http.IncomingMessage, res: http.ServerResponse, encoded: string | null): void {
    if (!encoded) {
      res.writeHead(400).end('missing path');
      return;
    }
    let file: string;
    try {
      file = Buffer.from(String(encoded), 'base64url').toString('utf8');
    } catch {
      res.writeHead(400).end('bad path');
      return;
    }

    if (!allowed.has(path.resolve(file))) {
      res.writeHead(403).end('not permitted');
      return;
    }

    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404).end('not found');
        return;
      }

      const type = TYPES[path.extname(file).toLowerCase()] ?? 'video/mp4';
      const range = req.headers.range;

      if (!range) {
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store'
        });
        fs.createReadStream(file).pipe(res);
        return;
      }

      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!m) {
        refuseRange(res, stat.size);
        return;
      }

      let start: number;
      let end: number;
      if (m[1] === '') {
        /* suffix form: "bytes=-500" means the last 500 bytes */
        const len = parseInt(m[2] ?? '', 10);
        if (!isFinite(len) || len <= 0) {
          refuseRange(res, stat.size);
          return;
        }
        start = Math.max(0, stat.size - len);
        end = stat.size - 1;
      } else {
        start = parseInt(m[1] ?? '', 10);
        end = m[2] === '' ? stat.size - 1 : parseInt(m[2] ?? '', 10);
      }

      if (!isFinite(start) || start >= stat.size || start < 0) {
        refuseRange(res, stat.size);
        return;
      }
      if (!isFinite(end) || end >= stat.size) end = stat.size - 1;
      if (end < start) {
        refuseRange(res, stat.size);
        return;
      }

      res.writeHead(206, {
        'Content-Type': type,
        'Content-Length': end - start + 1,
        'Content-Range': 'bytes ' + start + '-' + end + '/' + stat.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(file, { start, end }).pipe(res);
    });
  }

  return {
    server,
    allow(file) {
      allowed.add(path.resolve(file));
    },
    isAllowed(file) {
      return allowed.has(path.resolve(file));
    },
    listen() {
      return new Promise((resolve, reject) => {
        server.on('error', reject);
        /* port 0: the OS picks a free one. Storage never depends on the origin, so the
           port can change between runs without stranding any notes. */
        server.listen(opts.port ?? 0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
      });
    }
  };
}
