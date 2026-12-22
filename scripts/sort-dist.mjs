/*
 * Sorts the build output into one folder per artifact, so the installer and the
 * portable exe are never mistaken for one another:
 *
 *   dist/
 *     installer/   Mat Notes Setup <version>.exe, its blockmap, latest.yml
 *     portable/    MatNotes-<version>-portable.exe
 *     win-unpacked/, builder-debug.yml     build intermediates, left where they are
 *
 * Run by `npm run dist` after electron-builder. It moves only files it recognises by
 * name, never touches a folder, and leaves anything it does not recognise alone.
 * Carried over from Video Notes' build/sort-dist.js.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

/* file name -> the folder it belongs in */
const RULES = [
  { dir: 'installer', test: (n) => /setup.*\.exe$/i.test(n) },
  { dir: 'installer', test: (n) => /setup.*\.exe\.blockmap$/i.test(n) },
  { dir: 'installer', test: (n) => /^latest.*\.yml$/i.test(n) },
  { dir: 'portable', test: (n) => /portable\.exe$/i.test(n) }
];

if (!existsSync(DIST)) {
  console.log('no dist folder - nothing to sort');
  process.exit(0);
}

const moved = [];
for (const entry of readdirSync(DIST, { withFileTypes: true })) {
  if (!entry.isFile()) continue; /* never touch a folder */
  const rule = RULES.find((r) => r.test(entry.name));
  if (!rule) continue;
  const target = join(DIST, rule.dir);
  mkdirSync(target, { recursive: true });
  const to = join(target, entry.name);
  if (existsSync(to)) rmSync(to);
  renameSync(join(DIST, entry.name), to);
  moved.push(`${rule.dir}/${entry.name}`);
}

if (!moved.length) {
  console.log('dist: nothing to sort (already sorted?)');
} else {
  console.log('dist:');
  for (const m of moved) console.log(`  ${m}`);
  console.log('\nTo share these, tag a version on master - the release workflow builds');
  console.log('and publishes them. See "Releasing" in README.md.');
}
