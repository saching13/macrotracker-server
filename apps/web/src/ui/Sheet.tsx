import { type ReactNode, useEffect, useRef } from 'react';
import { Icon } from '../components/ui';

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
  useEffect(() => {
    const d = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    d.showModal();
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      d.close();
      before?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="app-sheet"
      aria-label={title}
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
        <h2>{title}</h2>
        <button className="icon-button" type="button" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="app-sheet-body page-body">{children}</div>
    </dialog>
  );
}
