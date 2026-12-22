import type { ComponentProps } from 'react';

/** Filled is the page's one main action; the others are quieter. Delete is red without a fill, for long lists. */
export function AppButton({
  kind = 'tonal',
  wide,
  ...button
}: { kind?: 'filled' | 'tonal' | 'plain' | 'destructive' | 'delete'; wide?: boolean } & Omit<
  ComponentProps<'button'>,
  'className'
>) {
  return <button type="button" className={`app-button ${kind}${wide ? ' wide' : ''}`} {...button} />;
}
