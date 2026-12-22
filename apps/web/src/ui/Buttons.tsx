import { Link, type LinkProps } from '@tanstack/react-router';
import type { ComponentProps, ReactNode } from 'react';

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

/** A button that opens a page: a real link, so it can open in a new tab. */
export function ButtonLink({
  kind = 'tonal',
  wide,
  to,
  params,
  search,
  label,
  children,
}: {
  kind?: 'filled' | 'tonal' | 'plain';
  wide?: boolean;
  to: LinkProps['to'];
  params?: Record<string, string>;
  search?: Record<string, string | number | undefined>;
  /** Its name, when what it shows isn't enough. */
  label?: string;
  children: ReactNode;
}) {
  return (
    <Link
      className={`app-button ${kind}${wide ? ' wide' : ''}`}
      to={to}
      params={params as LinkProps['params']}
      search={search as LinkProps['search']}
      aria-label={label}
    >
      {children}
    </Link>
  );
}
