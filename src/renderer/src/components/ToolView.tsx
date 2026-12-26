import { toolById, type ToolId } from '@shared/tools';
import { useApp } from '../state/app';
import { MapEditorPage } from './MapEditor';
import { StudyPage } from './StudyView';
import { GraphPage } from './GraphView';
import { MapsPage, PagesPage } from './RecapLists';
import { ReviewPage } from './ReviewPage';
import { SessionsPage } from './SessionsPage';
import { SummaryPage } from './SummaryPage';
import { ClipperPage, DownloadPage } from './VideoEditor';
import { ClipsPage } from './VideoLibrary';
import styles from './Shell.module.css';

/* What each sub-tab will hold, until it does. */
const COMING: Record<string, string> = {};

/* The sub-tabs that are built. Each stays mounted while its tool is open. */
const PAGES: Record<string, (active: boolean) => React.ReactNode> = {
  'review/sessions': () => <SessionsPage />,
  'review/review': (active) => <ReviewPage active={active} />,
  'review/summary': () => <SummaryPage />,
  'recap/maps': (active) => <MapsPage active={active} />,
  'recap/editor': () => <MapEditorPage />,
  'recap/study': () => <StudyPage />,
  'recap/graph': (active) => <GraphPage active={active} />,
  'recap/pages': (active) => <PagesPage active={active} />,
  'editor/clips': (active) => <ClipsPage active={active} />,
  'editor/clipper': (active) => <ClipperPage active={active} />,
  'editor/download': (active) => <DownloadPage active={active} />
};

/* A tool open as a tab: its sub-tabs along the top, the chosen one below. */
export function ToolView(props: { tool: ToolId; active: boolean }) {
  const tool = toolById(props.tool);
  const current = useApp((s) => s.subTab[props.tool]);
  const showSubTab = useApp((s) => s.showSubTab);
  if (!tool) return null;
  const active = tool.tabs.find((t) => t.id === current) ?? tool.tabs[0]!;

  return (
    <div className={styles.tool} hidden={!props.active} data-testid={`tool-view-${tool.id}`}>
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
      {tool.tabs.map((t) => {
        const page = PAGES[tool.id + '/' + t.id];
        const shown = t.id === active.id;
        if (!page && !shown) return null;
        return (
          <section key={t.id} className={`${styles.page} ${t.id === 'review' || t.id === 'editor' || t.id === 'study' || t.id === 'graph' || t.id === 'clipper' ? styles.fullPage : ''}`} hidden={!shown} data-testid={`page-${tool.id}-${t.id}`}>
            {page ? (
              page(shown && props.active)
            ) : (
              <div className={styles.placeholder}>
                <h3>{t.name}</h3>
                <p>{COMING[tool.id + '/' + t.id] ?? 'Coming soon.'}</p>
                <span className={styles.coming}>Coming soon</span>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
