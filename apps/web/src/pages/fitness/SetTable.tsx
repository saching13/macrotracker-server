import { SET_TYPES, type SetType } from '@macrotracker/shared/fitness';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useRef } from 'react';
import { Icon } from '../../components/ui';
import { AppButton, Menu, type MenuItem } from '../../ui';
import { SET_TYPE_LABELS } from './common';
import './editors.css';

/*
 * What the workout and routine editors share: the table of sets, the set's
 * and the exercise's menus (the phone's items, workout-menus.ts there), and
 * keyboard entry. Values are plain numbers; Enter moves to the next one, as
 * Tab does, and never saves.
 */

/** The sets of one exercise, a row each, then Add Set. Rows are `tr`s with a `SetCell` per column. */
export function SetTable({
  label,
  headers,
  onAdd,
  children,
}: {
  label: string;
  /** After the set's own column. */
  headers: string[];
  onAdd: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const at = e.target as HTMLElement;
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !at.matches('[data-cell]')) return;
    // An open list of choices takes the Enter itself.
    if (at instanceof HTMLSelectElement && isOpen(at)) return;
    e.preventDefault();
    const cells = [...box.current!.querySelectorAll<HTMLElement>('[data-cell], [data-add-set] button')];
    const next = cells[cells.indexOf(at) + (e.shiftKey ? -1 : 1)];
    next?.focus();
    if (next instanceof HTMLInputElement) next.select();
  };
  return (
    <div className="set-box" ref={box} onKeyDown={onKeyDown}>
      <table className="set-table" aria-label={label}>
        <thead>
          <tr>
            {['Set', ...headers].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      <div className="add-set" data-add-set>
        <AppButton kind="plain" onClick={onAdd}>
          Add Set
        </AppButton>
      </div>
    </div>
  );
}

function isOpen(select: HTMLSelectElement): boolean {
  try {
    return select.matches(':open');
  } catch {
    // Not known to this browser.
    return false;
  }
}

/** `header` names the value where the columns don't fit and each set is a block. */
export function SetCell({ header, children }: { header?: string; children: ReactNode }) {
  return <td data-header={header}>{children}</td>;
}

/** A number in the table; `bad` when what's typed can't be read. */
export function CellInput({
  label,
  bad,
  onChange,
  ...input
}: { label: string; bad?: boolean; onChange: (text: string) => void } & Omit<
  ComponentProps<'input'>,
  'onChange' | 'className'
>) {
  return (
    <input
      className="cell"
      data-cell
      autoComplete="off"
      placeholder="–"
      aria-label={label}
      aria-invalid={bad || undefined}
      onChange={(e) => onChange(e.target.value)}
      {...input}
    />
  );
}

export function CellSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly number[];
  onChange: (value: string) => void;
}) {
  return (
    <select
      className="cell"
      data-cell
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">–</option>
      {options.map((o) => (
        <option key={o} value={String(o)}>
          {o}
        </option>
      ))}
    </select>
  );
}

/** The set's number (or its type's letter), which opens its menu. */
export function SetMenu({
  name,
  tag,
  type,
  onType,
  onCopy,
  onDelete,
}: {
  name: string;
  tag: string;
  type: SetType;
  onType: (t: SetType) => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  return (
    <Menu
      label={`${name} options`}
      className="set-number"
      items={[
        ...SET_TYPES.map((t) => ({
          label: SET_TYPE_LABELS[t]!,
          checked: t === type,
          onPress: () => onType(t),
        })),
        { label: 'Copy Set', section: 1, onPress: onCopy },
        { label: 'Delete Set', section: 1, destructive: true, onPress: onDelete },
      ]}
    >
      {tag}
    </Menu>
  );
}

/** An exercise's name with its menu, over its card. */
export function ExerciseHead({
  title,
  superset,
  items,
}: {
  title: string;
  /** Its superset's number, from 1. */
  superset: number | null;
  items: MenuItem[];
}) {
  return (
    <div className="exercise-title">
      <h2>
        {title}
        {superset !== null && <span className="secondary"> · Superset {superset}</span>}
      </h2>
      <Menu label={`${title} options`} items={items}>
        <Icon name="more" />
      </Menu>
    </div>
  );
}

/** An exercise's menu, as on the phone. */
export function exerciseItems<T extends { key: string; superset_group: number | null }>(
  list: readonly T[],
  i: number,
  on: { swap?: () => void; move: (by: -1 | 1) => void; superset: () => void; remove: () => void },
): MenuItem[] {
  const last = i === list.length - 1;
  const grouped = list[i]!.superset_group !== null;
  return [
    ...(on.swap ? [{ label: 'Swap', onPress: on.swap }] : []),
    { label: 'Move Up', section: 1, disabled: i === 0, onPress: () => on.move(-1) },
    { label: 'Move Down', section: 1, disabled: last, onPress: () => on.move(1) },
    {
      label: grouped ? 'Remove from Superset' : 'Superset with Next',
      section: 1,
      disabled: !grouped && last,
      onPress: on.superset,
    },
    { label: 'Remove', section: 2, destructive: true, onPress: on.remove },
  ];
}
