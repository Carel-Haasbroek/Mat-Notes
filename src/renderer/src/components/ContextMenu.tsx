import { isKey } from '@shared/help';
import { useEffect, useRef } from 'react';
import styles from './Sessions.module.css';

export interface MenuItem {
  label: string;
  action: () => void;
  danger?: boolean;
}

/* A small right-click menu at the pointer. Any click elsewhere or Escape closes it. */
export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const { onClose } = props;
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (el.current && !el.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (isKey(e, 'app.close')) onClose();
    };
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', key);
    el.current?.querySelector('button')?.focus();
    return () => {
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);

  /* kept inside the window */
  const left = Math.min(props.x, window.innerWidth - 200);
  const top = Math.min(props.y, window.innerHeight - 40 - props.items.length * 32);

  return (
    <div ref={el} className={`${styles.menu} mn-panel`} style={{ left, top }} role="menu" data-testid="context-menu">
      {props.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={item.danger ? 'danger' : ''}
          onClick={() => {
            onClose();
            item.action();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
