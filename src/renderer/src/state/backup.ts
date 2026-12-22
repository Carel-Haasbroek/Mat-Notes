import {
  buildBackup,
  backupKeys,
  isNoteList,
  mergeLibraryEntries,
  mergeNoteLists,
  newAngles,
  newClips,
  parseBackup,
  plural,
  restoreKey,
  restoreSummary,
  stamp,
  type AngleRecord,
  type Clip,
  type Summary
} from '@shared/backup';
import { LIB_KEY, parseLibrary } from '@shared/sessions';
import { useApp } from './app';
import { useSessions } from './sessions';

/*
 * Export all notes and Import backup, in Video Notes' backup format. Import only ever
 * adds: no note, comment, summary or clip already here is changed or removed.
 */

const store = () => window.matNotes.store;
const parse = (raw: string | null): unknown => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/** Writes every note, summary and clip record to one file the user names. */
export async function exportAll(): Promise<void> {
  const notify = useApp.getState().notify;
  const vaults = useApp.getState().vaults;
  const keys = backupKeys(await store().keys());
  const rows = await Promise.all(keys.map(async (key) => ({ key, value: await store().get(key) })));
  const library = parseLibrary(await store().get(LIB_KEY));
  const out = buildBackup(rows, library, vaults);
  if (!out.notes && !out.summaries && !out.clips && !out.angles) return notify('There is nothing to back up yet.');
  const file = await window.matNotes.files.saveText('mat-notes-backup-' + stamp(), JSON.stringify(out.backup), 'json');
  if (!file) return;
  const bits: string[] = [];
  if (out.notes) bits.push(plural(out.notes, 'note', 'notes') + ' across ' + plural(out.sessions, 'session', 'sessions'));
  if (out.summaries) bits.push(plural(out.summaries, 'summary', 'summaries'));
  if (out.clips) bits.push(plural(out.clips, 'clip', 'clips'));
  if (out.angles) bits.push(plural(out.angles, 'camera angle', 'camera angles'));
  notify('Saved ' + bits.join(' and ') + ' to ' + file + '.');
}

/** Reads a backup the user picks and adds what this vault does not have. */
export async function importBackup(): Promise<void> {
  const notify = useApp.getState().notify;
  const picked = await window.matNotes.files.openText('json');
  if (!picked) return;
  const data = parseBackup(picked.text);
  if (!data) return notify('“' + picked.name + '” is not a Mat Notes or Video Notes backup file.');

  const app = useApp.getState();
  const vaults = app.vaults.filter((v) => v.available && v.writable);
  if (!vaults.length) return notify('None of your vaults can be written to, so nothing can be restored.');
  const fallback = (vaults.find((v) => v.isDefault) ?? vaults[0]!).id;
  const keyFor = (k: string) => restoreKey(k, data, vaults, fallback);

  let notesAdded = 0;
  let commentsAdded = 0;
  let sessions = 0;
  let summariesAdded = 0;
  let summariesKept = 0;
  let clipsAdded = 0;
  const failed: string[] = [];
  const put = async (k: string, v: unknown) => {
    if (!(await store().set(k, JSON.stringify(v)))) failed.push(k);
  };

  for (const [payloadKey, incoming] of Object.entries(data.videos)) {
    if (!isNoteList(incoming)) continue;
    const k = keyFor(payloadKey);
    const have = parse(await store().get(k));
    const r = mergeNoteLists(isNoteList(have) ? have : [], incoming);
    if (!r.addedNotes && !r.addedComments) continue;
    notesAdded += r.addedNotes;
    commentsAdded += r.addedComments;
    sessions++;
    await put(k, r.notes);
  }
  for (const [payloadKey, incoming] of Object.entries(data.summaries)) {
    if (!incoming || typeof incoming.text !== 'string' || !incoming.text.trim()) continue;
    const k = keyFor(payloadKey);
    const verdict = restoreSummary(parse(await store().get(k)) as Summary | null, incoming);
    if (verdict === 'add') {
      summariesAdded++;
      await put(k, incoming);
    } else if (verdict === 'kept') summariesKept++;
  }
  for (const [payloadKey, incoming] of Object.entries(data.clips)) {
    if (!Array.isArray(incoming) || !incoming.length) continue;
    const k = keyFor(payloadKey);
    const have = (parse(await store().get(k)) as { clips?: Clip[] } | null)?.clips ?? [];
    const fresh = newClips(have, incoming);
    if (!fresh.length) continue;
    clipsAdded += fresh.length;
    await put(k, { clips: fresh });
  }
  let anglesAdded = 0;
  for (const [payloadKey, incoming] of Object.entries(data.angles ?? {})) {
    if (!Array.isArray(incoming) || !incoming.length) continue;
    const k = keyFor(payloadKey);
    const have = (parse(await store().get(k)) as { angles?: AngleRecord[] } | null)?.angles ?? [];
    const fresh = newAngles(have, incoming);
    if (!fresh.length) continue;
    anglesAdded += fresh.length;
    await put(k, { angles: [...have, ...fresh] });
  }
  const library = parseLibrary(await store().get(LIB_KEY));
  await put(LIB_KEY, mergeLibraryEntries(library, data.library, keyFor));
  await useSessions.getState().load();
  useSessions.getState().reloadNotes();

  const bits: string[] = [];
  if (notesAdded) bits.push(plural(notesAdded, 'note', 'notes') + ' across ' + plural(sessions, 'session', 'sessions'));
  if (commentsAdded) bits.push(plural(commentsAdded, 'comment', 'comments') + ' on notes you already had');
  if (summariesAdded) bits.push(plural(summariesAdded, 'summary', 'summaries'));
  if (clipsAdded) bits.push(plural(clipsAdded, 'clip', 'clips'));
  if (anglesAdded) bits.push(plural(anglesAdded, 'camera angle', 'camera angles'));
  let msg = bits.length ? 'Restored ' + bits.join(' and ') + '. Nothing was removed.' : 'Everything in that backup was already here, so nothing was added.';
  if (summariesKept) msg += ' ' + plural(summariesKept, 'summary was', 'summaries were') + ' left alone because there was text there already.';
  if (failed.length) msg += ' ' + plural(failed.length, 'record', 'records') + ' could not be saved: is a vault read-only?';
  notify(msg);
}
