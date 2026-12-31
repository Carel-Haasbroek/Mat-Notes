/*
 * Reading many files at once, a fixed number at a time. Node's async fs runs on its own
 * thread pool, so a dozen reads in flight overlap their waits; that matters most on a
 * Drive or network folder, where each read is a round trip. A fixed pool fed by a queue
 * keeps the number steady however deep or wide the folders are.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

/** reads in flight at once */
export const READS_AT_ONCE = 12;

/** Runs `fn` over every item, at most `limit` at a time; results keep the items' order. */
export async function pooled<T, R>(items: readonly T[], fn: (item: T) => Promise<R>, limit = READS_AT_ONCE): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export interface Walked {
  /** every folder, as paths with forward slashes, without the root ('' is never listed) */
  dirs: string[];
  /** every file, with when it last changed */
  files: { rel: string; modified: number }[];
}

/*
 * Every folder and file under `root`, skipping names that start with a dot (Obsidian's
 * and Drive's own) and half-written .part files. Folders wait in a queue; a fixed pool of
 * workers takes the newest first, so it goes down a branch before across, and each folder
 * read adds its children to the queue.
 */
export async function walk(root: string, limit = READS_AT_ONCE): Promise<Walked> {
  const dirs: string[] = [];
  const files: { rel: string; modified: number }[] = [];
  const queue: string[] = [''];
  let busy = 0;
  await new Promise<void>((done) => {
    const pump = (): void => {
      if (!queue.length && !busy) return done();
      while (queue.length && busy < limit) {
        const rel = queue.pop()!;
        busy++;
        void readDir(rel).finally(() => {
          busy--;
          pump();
        });
      }
    };
    const readDir = async (rel: string): Promise<void> => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
      } catch {
        return;
      }
      const stats: Promise<void>[] = [];
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) {
          dirs.push(r);
          queue.push(r);
        } else if (e.isFile() && !/\.part$/i.test(e.name)) {
          stats.push(
            fs.promises.stat(path.join(root, r)).then(
              (st) => void files.push({ rel: r, modified: st.mtimeMs }),
              () => void files.push({ rel: r, modified: 0 })
            )
          );
        }
      }
      await Promise.all(stats);
    };
    pump();
  });
  return { dirs, files };
}
