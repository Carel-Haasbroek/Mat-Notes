import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/*
 * A small zip writer for the whole-vault backup, built on Node's own zlib so nothing has
 * to be downloaded. Text-like files are deflated; video and other large binaries are
 * stored as they are, streamed through so a big clip never sits whole in memory. Each
 * entry carries a data descriptor, so its size and checksum come after its bytes.
 *
 * Limits: classic zip, not zip64, so the archive and each file stay under 4 GB and the
 * count under 65535. backupPlan says so before anything is written.
 */

export const ZIP_LIMIT = 0xffffffff - 64 * 1024 * 1024;
export const ZIP_MAX_FILES = 65535;

const COMPRESS = /\.(json|md|canvas|txt|csv|html?|css|js|svg|xml|yml|yaml)$/i;
export const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|mpg|mpeg|ts)$/i;

const table = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
/* zlib.crc32 where Node has it, the classic table otherwise */
export function crc32(buf: Buffer, prev = 0): number {
  const z = zlib as unknown as { crc32?: (b: Buffer, p: number) => number };
  if (typeof z.crc32 === 'function') return z.crc32(buf, prev) >>> 0;
  let c = ~prev >>> 0;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  };
}

export interface ZipFile {
  /** absolute path on disk */
  abs: string;
  /** its path inside the zip, forward slashes */
  name: string;
}

interface Written {
  name: Buffer;
  crc: number;
  csize: number;
  usize: number;
  method: number;
  time: number;
  date: number;
  offset: number;
}

/** Every file under a folder, as zip entries named from that folder down. */
export function listFiles(root: string, prefix: string, skip: (rel: string) => boolean = () => false): ZipFile[] {
  const out: ZipFile[] = [];
  const walk = (dir: string, rel: string) => {
    let names: fs.Dirent[];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      const r = rel ? rel + '/' + d.name : d.name;
      if (skip(r)) continue;
      const abs = path.join(dir, d.name);
      if (d.isDirectory()) walk(abs, r);
      else if (d.isFile()) out.push({ abs, name: prefix + r });
    }
  };
  walk(root, '');
  return out;
}

/*
 * Writes the zip to a temporary name beside the target and renames it into place once
 * whole, so a failed or cancelled backup never leaves a half-written file that looks
 * like a good one.
 */
export async function writeZip(target: string, files: ZipFile[], onProgress?: (done: number) => void): Promise<{ files: number; bytes: number }> {
  if (files.length > ZIP_MAX_FILES) throw new Error('too many files for one zip (' + files.length + ')');
  const tmp = target + '.part';
  const fd = fs.openSync(tmp, 'w');
  let pos = 0;
  const write = (b: Buffer) => {
    fs.writeSync(fd, b);
    pos += b.length;
    if (pos > ZIP_LIMIT) throw new Error('the backup is larger than 4 GB');
  };
  const done: Written[] = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      const st = fs.statSync(f.abs);
      const { time, date } = dosTime(st.mtime);
      const name = Buffer.from(f.name, 'utf8');
      const deflate = COMPRESS.test(f.name);
      const method = deflate ? 8 : 0;
      const offset = pos;
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0);
      head.writeUInt16LE(20, 4);
      head.writeUInt16LE(0x0808, 6); /* sizes follow the data; names are UTF-8 */
      head.writeUInt16LE(method, 8);
      head.writeUInt16LE(time, 10);
      head.writeUInt16LE(date, 12);
      head.writeUInt16LE(name.length, 26);
      write(head);
      write(name);

      let crc = 0;
      let usize = 0;
      let csize = 0;
      if (deflate) {
        const data = fs.readFileSync(f.abs);
        crc = crc32(data);
        usize = data.length;
        const z = zlib.deflateRawSync(data, { level: 6 });
        csize = z.length;
        write(z);
      } else {
        /* streamed in chunks: a long video never has to fit in memory */
        const src = fs.openSync(f.abs, 'r');
        try {
          const chunk = Buffer.alloc(1024 * 1024);
          for (;;) {
            const n = fs.readSync(src, chunk, 0, chunk.length, null);
            if (!n) break;
            const part = chunk.subarray(0, n);
            crc = crc32(part, crc);
            write(part);
            usize += n;
          }
        } finally {
          fs.closeSync(src);
        }
        csize = usize;
      }
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50, 0);
      desc.writeUInt32LE(crc >>> 0, 4);
      desc.writeUInt32LE(csize, 8);
      desc.writeUInt32LE(usize, 12);
      write(desc);
      done.push({ name, crc, csize, usize, method, time, date, offset });
      onProgress?.(i + 1);
    }

    const cdStart = pos;
    for (const e of done) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(0x0808, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.date, 14);
      h.writeUInt32LE(e.crc >>> 0, 16);
      h.writeUInt32LE(e.csize, 20);
      h.writeUInt32LE(e.usize, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt32LE(e.offset, 42);
      write(h);
      write(e.name);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(done.length, 8);
    end.writeUInt16LE(done.length, 10);
    end.writeUInt32LE(pos - cdStart, 12);
    end.writeUInt32LE(cdStart, 16);
    write(end);
    fs.closeSync(fd);
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {
      /* already closed */
    }
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  fs.renameSync(tmp, target);
  return { files: done.length, bytes: pos };
}

/*
 * Reads a zip's entries back: names, and each file's bytes, checked against its
 * checksum. Used to check a backup right after it is written, and by the tests.
 */
export function readZip(file: string): { name: string; data: Buffer }[] {
  const buf = fs.readFileSync(file);
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(endAt + 10);
  let p = buf.readUInt32LE(endAt + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip directory');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const lnl = buf.readUInt16LE(off + 26);
    const lxl = buf.readUInt16LE(off + 28);
    const start = off + 30 + lnl + lxl;
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    if (crc32(data) !== crc) throw new Error('checksum mismatch in ' + name);
    out.push({ name, data });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
