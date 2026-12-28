import { useEffect } from 'react';
import { ImportDialog } from './components/ImportDialog';
import { Home } from './components/Home';
import { HelpDialog } from './components/Help';
import { NameDialog, Preferences } from './components/Preferences';
import { UpdateBar } from './components/UpdateBar';
import { ToolView } from './components/ToolView';
import { TopBar } from './components/TopBar';
import { useApp } from './state/app';
import styles from './components/Shell.module.css';

/* StrictMode runs effects twice in development; the shell loads once. */
let loading: Promise<void> | null = null;

/*
 * The shell: the top bar with Home and a tab per open tool, the page underneath, and
 * Settings, Help, the name prompt and notices over it.
 */
export function App() {
  const ready = useApp((s) => s.ready);
  const view = useApp((s) => s.view);
  const open = useApp((s) => s.open);
  const notices = useApp((s) => s.notices);
  const dismiss = useApp((s) => s.dismiss);

  useEffect(() => {
    loading ??= useApp.getState().load();
  }, []);

  return (
    <div className={styles.app} data-ready={ready}>
      <TopBar />
      <UpdateBar />
      {/* open tools stay mounted while another tab is in front, so a video keeps its place */}
      <main className={`${styles.surface} mn-surface`}>
        {view === 'home' && <Home />}
        {open.map((id) => (
          <ToolView key={id} tool={id} active={view === id} />
        ))}
      </main>
      <Preferences />
      <HelpDialog />
      <NameDialog />
      <ImportDialog />
      <div className={styles.notices} aria-live="polite">
        {notices.map((n) =>
          n.action ? (
            <div key={n.id} className={`${styles.notice} ${styles.noticeRow}`} data-testid="notice">
              <span>{n.text}</span>
              <button
                type="button"
                className={styles.noticeAction}
                onClick={() => {
                  dismiss(n.id);
                  n.action!.run();
                }}
                data-testid="notice-action"
              >
                {n.action.label}
              </button>
            </div>
          ) : (
            <button key={n.id} type="button" className={styles.notice} onClick={() => dismiss(n.id)} data-testid="notice">
              {n.text}
            </button>
          )
        )}
      </div>
    </div>
  );
}
