/** Waiting for a page's content. */
export function Loading({ label = 'Loading' }: { label?: string }) {
  return <div className="spinner" role="status" aria-label={label} />;
}

/** What went wrong, read out as soon as it shows. */
export function ErrorText({ error }: { error: Error | string | null | undefined }) {
  if (!error) return null;
  return (
    <p className="error-text" role="alert">
      {typeof error === 'string' ? error : error.message}
    </p>
  );
}
