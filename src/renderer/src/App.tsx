import { useEffect, useState } from 'react';
import type { AppInfo } from '@shared/api';
import { TOOLS } from '@shared/tools';
import styles from './App.module.css';

/*
 * The skeleton's home screen: the tool launcher with every tool marked "coming".
 * Milestone 3 turns the tiles into tabs with sub-tabs; this proves the window, the
 * bridge to the main process and the build all work.
 */
export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    let live = true;
    window.matNotes.appInfo().then((i) => {
      if (live) setInfo(i);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <main className={styles.home}>
      <header className={styles.header}>
        <h1 className={styles.title}>Mat Notes</h1>
        <span className={styles.version} data-testid="version">
          {info ? `v${info.version}` : ''}
        </span>
      </header>

      <ul className={styles.tools} aria-label="Tools">
        {TOOLS.map((tool) => (
          <li key={tool.id}>
            <button
              type="button"
              className={styles.tile}
              disabled={!tool.ready}
              data-testid={`tool-${tool.id}`}
            >
              <span className={styles.toolName}>{tool.name}</span>
              <span className={styles.blurb}>{tool.blurb}</span>
              {!tool.ready && <span className={styles.coming}>Coming</span>}
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
