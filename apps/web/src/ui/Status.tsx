import { type ReactNode, useEffect, useRef } from 'react';

/** Scrolls its content into view when it appears: a result can be off screen from the button that made it. */
export function Reveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: newer browsers return a promise, which React would take for a cleanup.
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <div className="reveal" ref={ref}>
      {children}
    </div>
  );
}

/** Waiting for a page's content. */
export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div className="spinner" role="status" aria-label={label} />;
}

/** What went wrong: read out, and scrolled to, as soon as it shows. */
export function ErrorText({ error }: { error: Error | string | null | undefined }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const text = typeof error === 'string' ? error : error?.message;
  useEffect(() => {
    // In braces: newer browsers return a promise, which React would take for a cleanup.
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [text]);
  if (!text) return null;
  return (
    <p className="error-text" role="alert" ref={ref}>
      {text}
    </p>
  );
}
