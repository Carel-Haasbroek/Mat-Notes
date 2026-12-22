import { useEffect, useState } from 'react';
import type { AppInfo } from '@shared/api';
import { TOOLS } from '@shared/tools';
import { useApp } from '../state/app';
import styles from './Shell.module.css';

/* The launcher: one tile per tool. A ready tool opens as a tab; the rest say "coming". */
export function Home() {
  const openTool = useApp((s) => s.openTool);
  const userName = useApp((s) => s.prefs.userName);
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    let live = true;
    void window.matNotes.appInfo().then((i) => {
      if (live) setInfo(i);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className={styles.home}>
      <div className={styles.homeHead}>
        <h2 className={styles.homeTitle}>{userName ? 'Welcome back, ' + userName : 'Welcome'}</h2>
        <span className={styles.version} data-testid="version">
          {info ? `v${info.version}` : ''}
        </span>
      </div>
      <ul className={styles.tiles} aria-label="Tools">
        {TOOLS.map((tool) => (
          <li key={tool.id}>
            <button
              type="button"
              className={styles.tile}
              disabled={!tool.ready}
              onClick={() => openTool(tool.id)}
              data-testid={`tool-${tool.id}`}
            >
              <span className={styles.toolName}>{tool.name}</span>
              <span className={styles.blurb}>{tool.blurb}</span>
              {!tool.ready && <span className={styles.coming}>Coming</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
