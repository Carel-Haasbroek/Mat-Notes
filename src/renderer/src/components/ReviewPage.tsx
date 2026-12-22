import { entryName, fmt } from '@shared/sessions';
import { useApp } from '../state/app';
import { useSessions } from '../state/sessions';
import styles from './Sessions.module.css';

/*
 * The Review sub-tab. Until the player arrives (milestone 5) it shows which session is
 * open and where its video is, so opening, moving and relocating can all be seen.
 */
export function ReviewPage() {
  const current = useSessions((s) => s.current);
  const showSubTab = useApp((s) => s.showSubTab);

  if (!current) {
    return (
      <div className={styles.reviewEmpty} data-testid="review-empty">
        <p>No session is open.</p>
        <button type="button" className="primary" onClick={() => showSubTab('review', 'sessions')}>
          Choose a session
        </button>
      </div>
    );
  }

  const e = current.entry;
  const where =
    e.kind === 'youtube'
      ? (e.url ?? '') + (e.segment ? '  (' + fmt(e.segment.start) + '–' + fmt(e.segment.end) + ')' : '')
      : (current.video?.path ?? e.filePath ?? '');

  return (
    <div className={styles.review} data-testid="review-session">
      <h2 data-testid="review-title">{entryName(e)}</h2>
      <p className={styles.meta}>
        {e.kind === 'youtube' ? 'YouTube' : 'Video file'} · {e.vaultName ?? ''}
        {e.folder ? ' · ' + e.folder.split('/').join(' / ') : ''}
      </p>
      <p className={`${styles.where} mono`} data-testid="review-source">
        {where}
      </p>
      <div className={styles.playerSoon}>The player, drawing and notes arrive in the next milestone.</div>
    </div>
  );
}
