import { toolById, type ToolId } from '@shared/tools';
import { useApp } from '../state/app';
import styles from './Shell.module.css';

/* What each sub-tab will hold, until it does. */
const COMING: Record<string, string> = {
  'review/sessions': 'Your sessions, by vault and folder: open a video or a YouTube link, rename, move and tidy them.',
  'review/review': 'The player: draw on the frame, add notes, and keep comment threads on each moment.',
  'review/summary': 'Each coach’s written summary of the session, with the others’ shown beneath.'
};

/* A tool open as a tab: its sub-tabs along the top, the chosen one below. */
export function ToolView(props: { tool: ToolId }) {
  const tool = toolById(props.tool);
  const current = useApp((s) => s.subTab[props.tool]);
  const showSubTab = useApp((s) => s.showSubTab);
  if (!tool) return null;
  const active = tool.tabs.find((t) => t.id === current) ?? tool.tabs[0]!;

  return (
    <div className={styles.tool} data-testid={`tool-view-${tool.id}`}>
      <nav className={styles.subTabs} aria-label={tool.name}>
        {tool.tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.subTab} ${t.id === active.id ? styles.selected : ''}`}
            aria-current={t.id === active.id ? 'page' : undefined}
            onClick={() => showSubTab(tool.id, t.id)}
            data-testid={`subtab-${t.id}`}
          >
            {t.name}
          </button>
        ))}
      </nav>
      <section className={styles.page} data-testid={`page-${tool.id}-${active.id}`}>
        <div className={styles.placeholder}>
          <h3>{active.name}</h3>
          <p>{COMING[tool.id + '/' + active.id] ?? 'Coming soon.'}</p>
          <span className={styles.coming}>Coming soon</span>
        </div>
      </section>
    </div>
  );
}
