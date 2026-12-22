import { useCallback, useEffect, useState } from 'react';
import type { LockHolder } from '@shared/api';
import { useApp } from '../state/app';
import { Confirm } from '../components/Dialog';

export type LockState = { state: 'none' | 'mine' | 'theirs'; holder?: LockHolder };

/*
 * One editor at a time, for a map or a page: takes the lock while `active` (the file is
 * open and this coach can write), refreshes it every 30 s, and lets go when it closes.
 * `take(force)` tries again, or takes over.
 */
export function useEditLock(vaultId: string, path: string, active: boolean) {
  const me = useApp((s) => s.prefs.userName);
  const [lock, setLock] = useState<LockState>({ state: 'none' });
  const take = useCallback(
    async (force: boolean) => {
      const r = await window.matNotes.systems.lock(vaultId, path, force, me);
      if (r.ok) setLock({ state: 'mine' });
      else if ('holder' in r) setLock({ state: 'theirs', holder: r.holder });
      else setLock({ state: 'none' });
      return r.ok;
    },
    [vaultId, path, me]
  );
  useEffect(() => {
    if (!active) {
      setLock({ state: 'none' });
      return;
    }
    void take(false);
    /* refreshed while open; if someone took over meanwhile, this window stops editing */
    const t = window.setInterval(() => void take(false), 30_000);
    return () => {
      window.clearInterval(t);
      void window.matNotes.systems.unlock(vaultId, path);
    };
  }, [active, take, vaultId, path]);
  return { lock, take };
}

/** "Sam is editing this map": try again, or take over behind a warning. */
export function LockBanner(props: {
  lock: LockState;
  noun: 'map' | 'page';
  testPrefix: string;
  className: string;
  take: (force: boolean) => Promise<boolean>;
  /** reload the file after the lock is had */
  reload: () => unknown;
}) {
  const [asking, setAsking] = useState(false);
  const h = props.lock.holder;
  if (props.lock.state !== 'theirs' || !h) return null;
  const since = new Date(h.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <>
      <div className={props.className} data-testid={props.testPrefix + '-locked'}>
        <span>
          {h.who} is editing this {props.noun} (since {since}). You can look; it opens for editing when they close it.
        </span>
        <button
          type="button"
          onClick={async () => {
            if (await props.take(false)) await props.reload();
          }}
          data-testid={props.testPrefix + '-lock-retry'}
        >
          Try again
        </button>
        <button type="button" onClick={() => setAsking(true)} data-testid={props.testPrefix + '-take-over'}>
          Take over
        </button>
      </div>
      {asking && (
        <Confirm
          title="Take over editing?"
          message={
            h.who +
            ' has this ' +
            props.noun +
            ' open. If you take over, their changes from now on won’t be saved over yours; they’ll be told and can keep theirs as a copy. Anything they already saved stays. Only do this if they left it open by mistake.'
          }
          yes="Take over"
          danger
          onYes={async () => {
            setAsking(false);
            if (await props.take(true)) await props.reload();
          }}
          onNo={() => setAsking(false)}
        />
      )}
    </>
  );
}
