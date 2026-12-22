import { Link, type LinkProps } from '@tanstack/react-router';
import { type ComponentProps, type ReactNode, useId } from 'react';
import { Icon } from '../components/ui';

/** An inset grouped list: a gray header, rows in one card, and an optional footnote. */
export function Section({
  header,
  footer,
  children,
}: {
  header?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="list-section" aria-labelledby={header ? id : undefined}>
      {header && (
        <h2 className="list-header" id={id}>
          {header}
        </h2>
      )}
      <div className="list">{children}</div>
      {footer && <p className="list-footer">{footer}</p>}
    </section>
  );
}

function RowText({ title, detail }: { title: ReactNode; detail?: ReactNode }) {
  return (
    <span className="row-text">
      <span>{title}</span>
      {detail && <span className="row-detail">{detail}</span>}
    </span>
  );
}

/**
 * A row: plain, a link (with a chevron) with `to`, or a button with `onPress`.
 * `action` is for a button that does something, rather than opening what the row names.
 */
export function ListRow({
  title,
  detail,
  value,
  to,
  params,
  search,
  onPress,
  action,
  destructive,
  trailing,
  testId,
}: {
  title: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  to?: LinkProps['to'];
  params?: Record<string, string>;
  search?: Record<string, string | number | undefined>;
  onPress?: () => void;
  action?: boolean;
  destructive?: boolean;
  /** A control at the end; not with `to` or `onPress`. */
  trailing?: ReactNode;
  testId?: string;
}) {
  const body = (
    <>
      <RowText title={title} detail={detail} />
      {value != null && <span className="row-value">{value}</span>}
      {trailing}
    </>
  );
  if (to) {
    return (
      <Link
        className="list-row"
        to={to}
        params={params as LinkProps['params']}
        search={search as LinkProps['search']}
        data-testid={testId}
      >
        {body}
        <span className="chevron">
          <Icon name="forward" />
        </span>
      </Link>
    );
  }
  if (onPress) {
    return (
      <button
        type="button"
        className={`list-row${action ? ' action' : ''}${destructive ? ' destructive' : ''}`}
        onClick={onPress}
        data-testid={testId}
      >
        {body}
      </button>
    );
  }
  return (
    <div className="list-row" data-testid={testId}>
      {body}
    </div>
  );
}

/** A row that's a switch; the whole row toggles it. */
export function SwitchRow({
  title,
  detail,
  value,
  onChange,
}: {
  title: string;
  detail?: string;
  value: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="list-row">
      <span className="row-text">
        <span id={id}>{title}</span>
        {detail && (
          <span className="row-detail" id={`${id}d`}>
            {detail}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="toggle"
        aria-labelledby={id}
        aria-describedby={detail ? `${id}d` : undefined}
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

/** A row that picks one of a few values from the browser's own menu. */
export function PickerRow<T extends string>({
  title,
  value,
  options,
  onChange,
}: {
  title: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="list-row">
      <label className="row-text" htmlFor={id}>
        {title}
      </label>
      <select id={id} className="picker" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A labeled text field in a row, with an optional unit after it. */
export function FieldRow({
  label,
  suffix,
  ...input
}: { label: string; suffix?: string } & Omit<ComponentProps<'input'>, 'id' | 'className'>) {
  const id = useId();
  return (
    <div className={`list-row field${suffix ? ' short' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} {...input} aria-describedby={suffix ? `${id}s` : undefined} />
      {suffix && (
        <span className="row-value" id={`${id}s`}>
          {suffix}
        </span>
      )}
    </div>
  );
}
