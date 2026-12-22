import { createContext, type ReactNode, use, useCallback, useEffect, useId, useRef, useState } from 'react';
import { AppButton } from './Buttons';

interface Question {
  title: string;
  message?: string;
  /** The button that goes ahead, named for what it does. */
  action: string;
  destructive?: boolean;
}
type Ask = (q: Question) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

/** Asks before something that can't be undone; true when they went ahead. */
export function useConfirm(): Ask {
  const ask = use(ConfirmContext);
  if (!ask) throw new Error('useConfirm outside ConfirmProvider');
  return ask;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<{ question: Question; answer: (yes: boolean) => void } | null>(null);
  const ask = useCallback<Ask>((question) => new Promise((answer) => setOpen({ question, answer })), []);
  // Back or Forward leaves the page that asked: that's a no.
  useEffect(() => {
    if (!open) return;
    const left = () => {
      setOpen(null);
      open.answer(false);
    };
    window.addEventListener('popstate', left);
    return () => window.removeEventListener('popstate', left);
  }, [open]);
  return (
    <ConfirmContext value={ask}>
      {children}
      {open && (
        <Alert
          {...open.question}
          onAnswer={(yes) => {
            setOpen(null);
            open.answer(yes);
          }}
        />
      )}
    </ConfirmContext>
  );
}

function Alert({
  title,
  message,
  action,
  destructive,
  onAnswer,
}: Question & { onAnswer: (yes: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    d.showModal();
    return () => {
      d.close();
      before?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="alert"
      role="alertdialog"
      aria-labelledby={id}
      aria-describedby={message ? `${id}m` : undefined}
      // As in Sheet: a second Escape in a row skips onCancel.
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onAnswer(false);
      }}
      onCancel={(e) => {
        e.preventDefault();
        onAnswer(false);
      }}
    >
      <h2 id={id}>{title}</h2>
      {message && <p id={`${id}m`}>{message}</p>}
      <div className="alert-actions">
        <AppButton onClick={() => onAnswer(false)}>Cancel</AppButton>
        <AppButton kind={destructive ? 'destructive' : 'filled'} onClick={() => onAnswer(true)}>
          {action}
        </AppButton>
      </div>
    </dialog>
  );
}
