import { useEffect } from 'react';
import { SHORTCUTS, TOOL_HELP, isKey, type Shortcut } from '@shared/help';
import { TOOLS } from '@shared/tools';
import { useApp } from '../state/app';
import { Dialog } from './Dialog';
import styles from './Shell.module.css';

/*
 * Help: what each tool and tab is for, and every key. Both come from shared/help.ts,
 * the table the key handlers themselves read, so this is never out of date.
 */
const keyName = (combo: string): string =>
  combo
    .split('+')
    .map((k) => ({ ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Space: 'Space' })[k] ?? k)
    .join(' + ');

function Keys(props: { list: readonly Shortcut[] }) {
  if (!props.list.length) return null;
  return (
    <table className={styles.keys}>
      <tbody>
        {props.list.map((s) => (
          <tr key={s.id} data-testid="help-shortcut">
            <td>
              {s.keys.map((k, i) => (
                <span key={k}>
                  {i > 0 && ' or '}
                  <kbd>{keyName(k)}</kbd>
                </span>
              ))}
            </td>
            <td>{s.what}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function HelpDialog() {
  const open = useApp((s) => s.helpOpen);
  const setOpen = useApp((s) => s.setHelpOpen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!isKey(e, 'app.help')) return;
      e.preventDefault();
      useApp.getState().setHelpOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!open) return null;
  return (
    <Dialog title="Help" onClose={() => setOpen(false)} wide testId="help">
      <section className={styles.block}>
        <h3>Everywhere</h3>
        <Keys list={SHORTCUTS.filter((s) => s.where === 'app')} />
      </section>
      {TOOLS.map((t) => (
        <section key={t.id} className={styles.block} data-testid={'help-' + t.id}>
          <h3>{t.name}</h3>
          <p className={styles.hint}>{TOOL_HELP[t.id]}</p>
          {t.tabs.map((tab) => {
            const where = t.id + '/' + tab.id;
            return (
              <div key={tab.id} className={styles.helpTab}>
                <strong>{tab.name}</strong>
                <span className={styles.dim}>{TOOL_HELP[where]}</span>
                <Keys list={SHORTCUTS.filter((s) => s.where === where)} />
              </div>
            );
          })}
        </section>
      ))}
      <div className={styles.actions}>
        <button type="button" onClick={() => setOpen(false)} data-testid="help-close">
          Close
        </button>
      </div>
    </Dialog>
  );
}
