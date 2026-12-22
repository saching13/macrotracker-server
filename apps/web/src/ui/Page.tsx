import { Link, type LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Icon } from '../components/ui';

/** A page: its large title, an optional link back to the page it was opened from, and its actions. */
export function Page({
  title,
  back,
  actions,
  narrow,
  children,
}: {
  title: string;
  back?: { to: LinkProps['to']; label: string };
  actions?: ReactNode;
  /** For a single form or list. */
  narrow?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <div className="page-head">
        {back && (
          <Link className="back-link" to={back.to}>
            <Icon name="back" />
            {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {actions}
      </div>
      <div className={`page-body${narrow ? ' narrow' : ''}`}>{children}</div>
    </>
  );
}

/** Two columns on a computer, one on a phone, in reading order. */
export function Columns({ children }: { children: ReactNode }) {
  return <div className="columns">{children}</div>;
}
