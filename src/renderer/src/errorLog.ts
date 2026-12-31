import { SHORTCUTS, isKey } from '@shared/help';
import { useApp } from './state/app';

/*
 * What the window tells the error log (main/log.ts): its own errors, and the things done
 * in it, of which only the last 10 are ever written, beside an error.
 *
 * Nothing typed and no note is recorded: a click is named by the control's test id or
 * label (never its text, which can be a session or page name), a key only when it is
 * one of the app's shortcuts, and nothing at all while typing in a box.
 */

const typing = (el: Element | null): boolean =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable);

function nameOf(el: Element): string {
  const id = el.getAttribute('data-testid');
  if (id) return id;
  const label = el.getAttribute('aria-label') || el.getAttribute('title');
  if (label) return '“' + label.slice(0, 60) + '”';
  return (el.getAttribute('role') || el.tagName.toLowerCase()) + (el.closest('[data-testid]') ? ' in ' + el.closest('[data-testid]')!.getAttribute('data-testid') : '');
}

let started = false;

export function startErrorLog(): void {
  if (started) return;
  started = true;
  const log = window.matNotes.log;

  window.addEventListener('error', (e) => {
    const err = e.error as Error | undefined;
    log.error(err?.message || e.message || 'an error', err?.stack ?? (e.filename ? e.filename + ':' + e.lineno : ''));
  });
  window.addEventListener('unhandledrejection', (e) => {
    const why = e.reason as Error | string | undefined;
    log.error('not handled: ' + (typeof why === 'string' ? why : why?.message || String(why)), typeof why === 'object' ? (why?.stack ?? '') : '');
  });

  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element | null)?.closest('button, a, [role="menuitem"], [role="tab"], [role="treeitem"], [role="radio"], summary');
      if (el) log.event('clicked ' + nameOf(el));
    },
    true
  );
  document.addEventListener(
    'change',
    (e) => {
      const el = e.target as Element | null;
      if (el && (el.tagName === 'SELECT' || (el as HTMLInputElement).type === 'checkbox')) log.event('changed ' + nameOf(el));
    },
    true
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (typing(e.target as Element | null)) return;
      const hit = SHORTCUTS.find((s) => isKey(e, s.id));
      if (hit) log.event('pressed ' + hit.id);
    },
    true
  );

  /* which tool and tab is in front */
  let was = '';
  let wasDialogs = '';
  useApp.subscribe((s) => {
    const now = s.view === 'home' ? 'home' : s.view + '/' + (s.subTab[s.view] ?? '');
    if (now !== was) {
      was = now;
      log.event('showing ' + now);
    }
    const dialogs = [s.prefsOpen ? 'settings' : '', s.helpOpen ? 'help' : ''].filter(Boolean).join(', ');
    if (dialogs !== wasDialogs) {
      wasDialogs = dialogs;
      log.event(dialogs ? 'opened ' + dialogs : 'closed the dialog');
    }
  });
}
