import { type ReactNode, useEffect, useRef } from 'react';
import { Icon } from './Icon';

/**
 * A modal sheet: from the bottom on a phone, centered on a computer. Escape,
 * the backdrop and Close dismiss it. It can stay open while its content
 * changes; `onBack` then shows a Back button. Whatever has `data-autofocus`
 * gets the focus when it opens.
 */
export function Sheet({
  title,
  onBack,
  onClose,
  children,
}: {
  title: string;
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const d = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    d.showModal();
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      d.close();
      // What opened it may be gone, as after a delete.
      if (before?.isConnected) before.focus();
      else document.querySelector<HTMLElement>('main h1')?.focus();
    };
  }, []);
  // New content took the focused control away, and nothing in it claimed the focus.
  useEffect(() => {
    if (!ref.current!.contains(document.activeElement)) heading.current?.focus();
  }, [title]);
  return (
    <dialog
      ref={ref}
      className="app-sheet"
      aria-label={title}
      // Browsers let only one Escape in a row be refused through onCancel; the next would close it unasked.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="app-sheet-head">
        {onBack ? (
          <button className="icon-button" type="button" aria-label="Back" onClick={onBack}>
            <Icon name="back" />
          </button>
        ) : (
          <span className="icon-button" aria-hidden="true" />
        )}
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <button className="icon-button" type="button" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="app-sheet-body page-body">{children}</div>
    </dialog>
  );
}
