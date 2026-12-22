import { useEffect, useRef, type ReactNode } from 'react';
import styles from './Shell.module.css';

/*
 * A modal panel over the app. Without onClose it cannot be dismissed - the first-run
 * name prompt is like that, since every note needs a name to be signed with.
 */
export function Dialog(props: {
  title: string;
  onClose?: () => void;
  wide?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const { onClose } = props;
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    /* focus the first field, or the panel itself so Escape and Tab start inside it */
    const first = panel.current?.querySelector<HTMLElement>('input, select, textarea');
    (first ?? panel.current)?.focus();
  }, []);

  return (
    <div
      className={styles.overlay}
      onMouseDown={(e) => {
        if (onClose && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        className={`${styles.dialog} ${props.wide ? styles.wide : ''} mn-panel`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        data-testid={props.testId}
      >
        <h2 className={styles.dialogTitle}>{props.title}</h2>
        {props.children}
      </div>
    </div>
  );
}

/** A question with a yes and a no. */
export function Confirm(props: {
  title: string;
  message: string;
  yes: string;
  danger?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <Dialog title={props.title} onClose={props.onNo} testId="confirm">
      <p className={styles.hint}>{props.message}</p>
      <div className={styles.actions}>
        <button type="button" onClick={props.onNo}>
          Cancel
        </button>
        <button type="button" className={props.danger ? 'danger' : 'primary'} onClick={props.onYes}>
          {props.yes}
        </button>
      </div>
    </Dialog>
  );
}

/** One line of text, e.g. a new name. Empty text cannot be saved. */
export function AskText(props: {
  title: string;
  hint?: string;
  value: string;
  maxLength?: number;
  onSave: (text: string) => void;
  onCancel?: () => void;
  testId?: string;
  /** shown under the field */
  extra?: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.select();
  }, []);
  return (
    <Dialog title={props.title} onClose={props.onCancel} testId={props.testId}>
      {props.hint && <p className={styles.hint}>{props.hint}</p>}
      <form
        className={styles.askForm}
        onSubmit={(e) => {
          e.preventDefault();
          const v = input.current?.value.trim() ?? '';
          if (v) props.onSave(v);
          else input.current?.focus();
        }}
      >
        <input
          ref={input}
          type="text"
          defaultValue={props.value}
          maxLength={props.maxLength ?? 60}
          spellCheck={false}
          aria-label={props.title}
        />
        <button type="submit" className="primary">
          Save
        </button>
        {props.onCancel && (
          <button type="button" onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </form>
      {props.extra}
    </Dialog>
  );
}
