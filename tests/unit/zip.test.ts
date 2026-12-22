import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { crc32, listFiles, readZip, writeZip } from '../../src/main/zip';

const roots: string[] = [];
function temp(): string {
  const d = mkdtempSync(join(tmpdir(), 'mat-notes-zip-'));
  roots.push(d);
  return d;
}
afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the backup zip', () => {
  it('checksums agree with the standard ones', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('every file goes in, under the vault name, and comes back byte for byte', async () => {
    const vault = temp();
    mkdirSync(join(vault, 'Sessions', 'Comp 2026', 'Joe ü'), { recursive: true });
    writeFileSync(join(vault, 'Sessions', 'Comp 2026', 'Joe ü', 'notes.jo-ab12.json'), JSON.stringify({ notes: Array(200).fill('hips low') }));
    writeFileSync(join(vault, 'Sessions', 'Comp 2026', 'Joe ü', 'summary.jo-ab12.md'), '# Good round');
    const video = Buffer.alloc(3 * 1024 * 1024 + 17);
    for (let i = 0; i < video.length; i++) video[i] = (i * 31) & 0xff;
    writeFileSync(join(vault, 'clip.mp4'), video);
    const files = listFiles(vault, 'My notes/');
    expect(files).toHaveLength(3);

    const out = join(temp(), 'backup.zip');
    const r = await writeZip(out, files);
    expect(r.files).toBe(3);
    expect(existsSync(out + '.part')).toBe(false);

    const back = readZip(out);
    expect(back.map((e) => e.name).sort()).toEqual(['My notes/Sessions/Comp 2026/Joe ü/notes.jo-ab12.json', 'My notes/Sessions/Comp 2026/Joe ü/summary.jo-ab12.md', 'My notes/clip.mp4']);
    expect(back.find((e) => e.name.endsWith('clip.mp4'))!.data.equals(video)).toBe(true);
    expect(back.find((e) => e.name.endsWith('.md'))!.data.toString()).toBe('# Good round');
  });

  it('Windows itself can open it', async () => {
    if (process.platform !== 'win32') return;
    const vault = temp();
    writeFileSync(join(vault, 'a.json'), '{"x":1}');
    mkdirSync(join(vault, 'sub'));
    writeFileSync(join(vault, 'sub', 'b.md'), 'hello');
    const out = join(temp(), 'b.zip');
    await writeZip(out, listFiles(vault, 'V/'));
    const dest = temp();
    execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${out}' -DestinationPath '${dest}'`]);
    expect(readFileSync(join(dest, 'V', 'sub', 'b.md'), 'utf8')).toBe('hello');
    expect(readFileSync(join(dest, 'V', 'a.json'), 'utf8')).toBe('{"x":1}');
  }, 30_000); /* PowerShell starts slowly on a busy machine */

  it('skips what it is told to', () => {
    const vault = temp();
    writeFileSync(join(vault, 'keep.json'), '1');
    writeFileSync(join(vault, 'clip.mp4'), '1');
    expect(listFiles(vault, '', (rel) => rel.endsWith('.mp4')).map((f) => f.name)).toEqual(['keep.json']);
  });
});
