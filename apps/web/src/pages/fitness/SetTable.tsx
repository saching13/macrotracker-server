import { type ExerciseType, SET_TYPES, type SetType } from '@macrotracker/shared/fitness';
import {
  displayDistanceToMeters,
  displayToKg,
  distanceLabel,
  massLabel,
  metersToDisplayDistance,
} from '@macrotracker/shared/units';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/ui';
import { AppButton, Menu, type MenuItem } from '../../ui';
import {
  type FitSettings,
  fmtClock,
  inputText,
  inputValue,
  clockText,
  parseClock,
  parseDecimal,
  parseDistance,
  SET_TYPE_LABELS,
  setFields,
  type StoredInput,
  unreadable,
  weightInput,
} from './common';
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
              <th key={h} scope="col" className={/^(Set|RPE|RIR)$/.test(h) ? 'narrow' : undefined}>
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
  on: {
    swap?: () => void;
    /** A routine's plan is replaced; a workout's exercise is swapped. */
    swapLabel?: string;
    move: (by: -1 | 1) => void;
    superset: () => void;
    remove: () => void;
  },
): MenuItem[] {
  const last = i === list.length - 1;
  const grouped = list[i]!.superset_group !== null;
  return [
    ...(on.swap ? [{ label: on.swapLabel ?? 'Swap', onPress: on.swap }] : []),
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

// ── Values ──

/** A set's measures, as stored until they're edited: kg, seconds and meters. */
export interface Measures {
  weight: StoredInput;
  duration: StoredInput;
  distance: StoredInput;
}

/** A short distance is in meters; others in the user's km or mi. */
const isShort = (t: ExerciseType | null) => t === 'short_distance_weight';
const round3 = (x: number) => String(Math.round(x * 1000) / 1000);

export const weightKg = (v: StoredInput, units: FitSettings) =>
  inputValue(v, (t) => {
    const w = parseDecimal(t);
    return w == null ? null : displayToKg(w, units.unit_weight);
  });
export const distanceM = (v: StoredInput, type: ExerciseType | null, units: FitSettings) =>
  inputValue(v, (t) => {
    const d = isShort(type) ? parseDecimal(t) : parseDistance(t);
    return d == null ? null : isShort(type) ? d : displayDistanceToMeters(d, units.unit_distance);
  });
export const durationS = (v: StoredInput) => inputValue(v, parseClock);

/** Whether a measure the exercise takes was typed but can't be read. */
export function badMeasures(s: Measures, type: ExerciseType | null): boolean {
  const f = setFields(type ?? 'weight_reps');
  return (
    (f.weight && unreadable(s.weight.text, parseDecimal)) ||
    (f.distance && unreadable(s.distance.text, parseDecimal)) ||
    (f.duration && unreadable(s.duration.text, parseClock))
  );
}

/** The columns an exercise's sets have, in the phone's order. */
export function valueHeaders(type: ExerciseType | null, units: FitSettings): string[] {
  const f = setFields(type ?? 'weight_reps');
  return [
    ...(f.weight ? [massLabel(units.unit_weight)] : []),
    ...(f.reps ? ['Reps'] : []),
    ...(f.distance ? [isShort(type) ? 'm' : distanceLabel(units.unit_distance)] : []),
    ...(f.duration ? ['Time'] : []),
  ];
}

export function ValueCells({
  name,
  type,
  units,
  set,
  reps,
  onChange,
}: {
  name: string;
  type: ExerciseType | null;
  units: FitSettings;
  set: Measures;
  /** The reps column's own field or fields. */
  reps: ReactNode;
  onChange: (patch: Partial<Measures>) => void;
}) {
  const f = setFields(type ?? 'weight_reps');
  const mass = massLabel(units.unit_weight);
  const distance = isShort(type) ? 'm' : distanceLabel(units.unit_distance);
  return (
    <>
      {f.weight && (
        <SetCell header={mass}>
          <CellInput
            label={`${name} weight (${mass})`}
            inputMode="decimal"
            value={inputText(set.weight, (kg) => weightInput(kg, units.unit_weight))}
            bad={unreadable(set.weight.text, parseDecimal)}
            onChange={(text) => onChange({ weight: { ...set.weight, text } })}
          />
        </SetCell>
      )}
      {f.reps && <SetCell header="Reps">{reps}</SetCell>}
      {f.distance && (
        <SetCell header={distance}>
          <CellInput
            label={`${name} distance (${distance})`}
            inputMode="decimal"
            value={inputText(set.distance, (m) =>
              round3(isShort(type) ? m : metersToDisplayDistance(m, units.unit_distance)),
            )}
            bad={unreadable(set.distance.text, parseDecimal)}
            onChange={(text) => onChange({ distance: { ...set.distance, text } })}
          />
        </SetCell>
      )}
      {f.duration && (
        <SetCell header="Time">
          <CellInput
            label={`${name} time`}
            placeholder="m:ss"
            value={inputText(set.duration, fmtClock)}
            bad={unreadable(set.duration.text, parseClock)}
            onChange={(text) => onChange({ duration: { ...set.duration, text } })}
            onBlur={() => {
              const { text } = set.duration;
              if (text !== null && clockText(text) !== text) {
                onChange({ duration: { ...set.duration, text: clockText(text) } });
              }
            }}
          />
        </SetCell>
      )}
    </>
  );
}

// ── Focus ──

/**
 * Focuses something the next render brings: a new set's first number, or what
 * stays when the focused control is gone. The first selector that matches wins.
 */
export function useFocusNext(): (...selectors: string[]) => void {
  const [next, setNext] = useState<string[] | null>(null);
  useEffect(() => {
    for (const s of next ?? []) {
      const e = document.querySelector<HTMLElement>(s);
      if (!e) continue;
      e.focus();
      if (e instanceof HTMLInputElement) e.select();
      break;
    }
  }, [next]);
  return (...selectors) => setNext(selectors);
}

export const UNREADABLE = 'A value marked in red can’t be used. Correct it or clear it.';
export const focusUnreadable = () =>
  document.querySelector<HTMLElement>('main [aria-invalid="true"]')?.focus();
