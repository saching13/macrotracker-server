import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../components/ui';

export interface MenuItem {
  label: string;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** One of several to choose from, with the current one marked. */
  checked?: boolean;
  /** Items of another section than the one before get a thicker line above. */
  section?: number;
}

/**
 * A button that opens a menu: arrow keys, Home and End move through it,
 * Escape and a click elsewhere close it, and focus goes back to the button.
 */
export function Menu({
  label,
  items,
  header,
  className = 'icon-button',
  children,
}: {
  /** The button's and the menu's name. */
  label: string;
  items: MenuItem[];
  /** Shown above the items; not an item itself. */
  header?: ReactNode;
  className?: string;
  /** What the button shows. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const options = () => [...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];

  useEffect(() => {
    if (!open) return;
    // Focus alone could leave the end of the menu under the tab bar.
    list.current?.scrollIntoView({ block: 'nearest' });
    options()[0]?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const left = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('popstate', left);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('popstate', left);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const all = options();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to: Record<string, number> = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    };
    if (e.key === 'Escape') close();
    else if (e.key === 'Tab') return setOpen(false);
    else if (e.key in to) all[to[e.key]!]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="menu-box" ref={box}>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {children}
      </button>
      {open && (
        <div className="menu">
          {header && <div className="menu-header">{header}</div>}
          <div id={id} ref={list} role="menu" aria-label={label} onKeyDown={onKeyDown}>
            {items.map((i, n) => (
              <button
                key={i.label}
                type="button"
                role={i.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={i.checked}
                disabled={i.disabled}
                tabIndex={-1}
                className={`${i.destructive ? 'destructive' : ''}${n > 0 && (i.section ?? 0) !== (items[n - 1]!.section ?? 0) ? ' new-section' : ''}`}
                onClick={() => {
                  close();
                  i.onPress();
                }}
              >
                <span>{i.label}</span>
                {i.checked && <Icon name="check" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
