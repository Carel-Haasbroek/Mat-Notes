import { useApp } from '../state/app';
import styles from './Shell.module.css';

/*
 * A quiet line under the top bar when a newer version is out. It only tells: the link
 * opens the release page in the browser, and "Not now" keeps that version from being
 * offered again.
 */
export function UpdateBar() {
  const update = useApp((s) => s.update);
  const dismissed = useApp((s) => s.prefs.dismissedUpdate);
  if (update.status !== 'newer' || !update.latest || update.latest === dismissed) return null;
  return (
    <div className={styles.updateBar} role="status" data-testid="update-bar">
      <span>Mat Notes {update.latest} is out. You have {update.current}.</span>
      {update.url && (
        <button type="button" className="primary" onClick={() => void window.matNotes.openExternal(update.url!)} data-testid="update-open">
          See what’s new
        </button>
      )}
      <button type="button" onClick={() => void useApp.getState().dismissUpdate()} data-testid="update-dismiss">
        Not now
      </button>
    </div>
  );
}
