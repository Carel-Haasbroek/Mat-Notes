import { Fragment, useEffect, useState } from 'react';
import { commentsOf, parseNotes } from '@shared/notes';
import { entryName, type LibraryEntry } from '@shared/sessions';
import { sameTitle, titleOf } from '@shared/pages';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import { useSystems } from '../state/systems';
import styles from './Page.module.css';

const LINK = /\[\[([^\]\n|#]+)(?:#[^\]\n|]*)?(?:\|([^\]\n]+))?\]\]/g;

/*
 * Opens the page a review note links to: in the session's own vault first, then any
 * vault that has it. A page not made yet is made in the session's vault, if this coach
 * can write there.
 */
export async function openLinkedPage(target: string, vaultId: string): Promise<void> {
  const { vaults, notify } = useApp.getState();
  const order = [vaultId, ...vaults.filter((v) => v.available && v.id !== vaultId).map((v) => v.id)].filter(Boolean);
  for (const id of order) {
    const found = await window.matNotes.systems.resolve(id, target);
    if (found && /\.md$/i.test(found)) {
      await useSystems.getState().refresh();
      return useSystems.getState().openPage(id, found);
    }
    if (found && /\.canvas$/i.test(found)) {
      await useSystems.getState().refresh();
      return useSystems.getState().openMap(id, found);
    }
    /* a picture or other file of that name: there's nothing to open, and no page to make */
    if (found) return notify('“' + target + '” is a file, not a page.');
  }
  const home = vaults.find((v) => v.id === vaultId && v.writable && v.available);
  if (!home) return notify('There’s no page called “' + target + '” yet.');
  const r = await window.matNotes.systems.ensurePage(home.id, target);
  if (!r.ok) return notify('That page can’t be made: ' + r.reason);
  await useSystems.getState().refresh();
  useSystems.getState().openPage(home.id, r.path);
}

/** A comment's text, with [[Page]] links that open the page in the Recap tool. */
export function LinkedText(props: { text: string; vaultId: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const m of props.text.matchAll(LINK)) {
    parts.push(<Fragment key={at}>{props.text.slice(at, m.index)}</Fragment>);
    const target = m[1]!.trim();
    parts.push(
      <a
        key={'l' + m.index}
        className={styles.wiki}
        onClick={(e) => {
          e.stopPropagation();
          void openLinkedPage(target, props.vaultId);
        }}
        title={'Open the page “' + target + '”'}
        data-testid="note-page-link"
      >
        {(m[2] ?? target).trim()}
      </a>
    );
    at = m.index! + m[0].length;
  }
  parts.push(<Fragment key={at}>{props.text.slice(at)}</Fragment>);
  return <>{parts}</>;
}

export interface ReviewMention {
  entry: LibraryEntry;
  session: string;
  time: number;
  text: string;
}

/** The review notes, in every session, whose comments link to a page of this title. */
export function useReviewMentions(title: string): ReviewMention[] | null {
  const library = useSessions((s) => s.library);
  const legacy = useApp((s) => s.prefs.legacyAuthor);
  const [found, setFound] = useState<ReviewMention[] | null>(null);
  useEffect(() => {
    let live = true;
    setFound(null);
    void (async () => {
      const out: ReviewMention[] = [];
      for (const entry of library) {
        const notes = parseNotes(await window.matNotes.store.get(entry.key));
        for (const n of notes)
          for (const c of commentsOf(n, legacy))
            for (const m of c.text.matchAll(LINK))
              if (sameTitle(titleOf(m[1]!.trim()), title)) {
                out.push({ entry, session: entryName(entry), time: n.time, text: c.text });
                break;
              }
      }
      out.sort((a, b) => a.session.localeCompare(b.session) || a.time - b.time);
      if (live) setFound(out);
    })();
    return () => {
      live = false;
    };
  }, [library, title, legacy]);
  return found;
}

/** Opens a session at a moment. */
export async function openMoment(m: ReviewMention): Promise<void> {
  await useSessions.getState().open(m.entry);
  /* its video missing, or finding it cancelled: no jump, or another session would take it */
  if (useSessions.getState().current?.entry.key !== m.entry.key) return;
  useSessions.getState().requestJump(m.time);
}

