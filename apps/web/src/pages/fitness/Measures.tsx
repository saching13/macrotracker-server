import { addDays, CIRCUMFERENCES, daysBetween, isStatDate } from '@macrotracker/shared/fitness';
import {
  cmToLengthUnit,
  displayToKg,
  kgToDisplay,
  lengthUnitLabel,
  lengthUnitToCm,
  massLabel,
} from '@macrotracker/shared/units';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError, unwrap } from '../../api/client';
import { Icon } from '../../ui/Icon';
import { today } from '../../format';
import {
  AppButton,
  Columns,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  Segmented,
  Sheet,
  useConfirm,
  useUnsaved,
} from '../../ui';
import { DISCARD } from '../../ui/Editor';
import {
  type FitSettings,
  fmtDateYear,
  moduleOn,
  parseDecimal,
  readNow,
  useFitnessSettings,
  useInvalidateFitness,
} from './common';
import { dayLabel } from './historyDates';
import './measures.css';

type MeasureKey = 'bf_percent' | 'lean_mass_kg' | (typeof CIRCUMFERENCES)[number];
/** What the chart can show: a value of an entry, or MacroTracker's weigh-ins. */
type MetricKey = 'weight' | MeasureKey;

/** In the order the form and the lists show them, named as on the phone. */
const LABELS: Record<MeasureKey, string> = {
  bf_percent: 'Body Fat',
  lean_mass_kg: 'Lean Mass',
  neck_cm: 'Neck',
  shoulder_cm: 'Shoulders',
  chest_cm: 'Chest',
  left_bicep_cm: 'Left Bicep',
  right_bicep_cm: 'Right Bicep',
  left_forearm_cm: 'Left Forearm',
  right_forearm_cm: 'Right Forearm',
  abdomen_cm: 'Abdomen',
  waist_cm: 'Waist',
  hips_cm: 'Hips',
  left_thigh_cm: 'Left Thigh',
  right_thigh_cm: 'Right Thigh',
  left_calf_cm: 'Left Calf',
  right_calf_cm: 'Right Calf',
};
const MEASURES: MeasureKey[] = ['bf_percent', 'lean_mass_kg', ...CIRCUMFERENCES];
const METRICS: MetricKey[] = ['weight', ...MEASURES];
const labelOf = (m: MetricKey) => (m === 'weight' ? 'Weight' : LABELS[m]);

const isMass = (m: MetricKey) => m === 'weight' || m === 'lean_mass_kg';
const unitOf = (m: MetricKey, u: FitSettings) =>
  m === 'bf_percent' ? '%' : isMass(m) ? massLabel(u.unit_weight) : lengthUnitLabel(u.unit_length);
/** Stored metric, shown and typed in the account's units. */
const toDisplay = (m: MetricKey, v: number, u: FitSettings) =>
  m === 'bf_percent' ? v : isMass(m) ? kgToDisplay(v, u.unit_weight) : cmToLengthUnit(v, u.unit_length);
const fromDisplay = (m: MeasureKey, v: number, u: FitSettings) =>
  m === 'bf_percent' ? v : isMass(m) ? displayToKg(v, u.unit_weight) : lengthUnitToCm(v, u.unit_length);
const round = (v: number, digits = 2) => Number(v.toFixed(digits));
const withUnit = (m: MetricKey, shown: number, u: FitSettings) =>
  `${round(shown)}${m === 'bf_percent' ? '' : ' '}${unitOf(m, u)}`;
const fmtValue = (m: MetricKey, v: number, u: FitSettings) => withUnit(m, toDisplay(m, v, u), u);

const dayName = (date: string, now: string) => (date === now ? 'Today' : dayLabel(date, now));

const RANGES = [
  { value: '1m', label: '1M', days: 30 },
  { value: '3m', label: '3M', days: 91 },
  { value: '6m', label: '6M', days: 182 },
  { value: '1y', label: '1Y', days: 365 },
  { value: 'all', label: 'All', days: null },
] as const;
type Range = (typeof RANGES)[number]['value'];

/** Every entry, oldest first, one per date; also one dated ahead by mistake, so it can be put right. */
const entriesQuery = {
  queryKey: ['fitness', 'body'],
  queryFn: () => unwrap(api.GET('/fitness/v1/body-measurements', { params: { query: {} } })),
};

export function MeasuresPage() {
  const settings = useFitnessSettings();
  const [editing, setEditing] = useState<{ date: string | null } | null>(null);
  const units = settings.data;
  const on = !!units && moduleOn(units, 'body');
  return (
    <Page
      title="Measurements"
      back={{ to: '/fitness/progress', label: 'Progress' }}
      actions={
        on && (
          <AppButton kind="filled" onClick={() => setEditing({ date: null })}>
            <Icon name="add" />
            Add Entry
          </AppButton>
        )
      }
    >
      {/* Not with units guessed: what's typed would be stored wrong. */}
      {!units && (settings.error ? <ErrorText error={settings.error} /> : <Loading />)}
      {units && !on && (
        <Section>
          <ListRow
            title="Measurements are off."
            detail="Turn on Body Measurements under Features in Settings to see and add them. Nothing you logged was deleted."
          />
          <ListRow title="Open Settings" to="/fitness/settings" />
        </Section>
      )}
      {on && <Measurements units={units} onEdit={(date) => setEditing({ date })} />}
      {on && editing && (
        <EntrySheet opened={editing.date} settings={units} onClose={() => setEditing(null)} />
      )}
    </Page>
  );
}

interface Point {
  date: string;
  /** Metric. */
  value: number;
}

function Measurements({ units, onEdit }: { units: FitSettings; onEdit: (date: string) => void }) {
  const date = today();
  const [picked, setPicked] = useState<MetricKey | null>(null);
  const [range, setRange] = useState<Range>('3m');
  const measurements = useQuery(entriesQuery);
  const from = addDays(date, -365 * 100);
  const weights = useQuery({
    queryKey: ['weights', from, date],
    queryFn: () => unwrap(api.GET('/macro/v1/weights', { params: { query: { from, to: date } } })),
  });

  // A row in Latest shows its chart, which can be off screen: the focus and the page go there.
  const latestBox = useRef<HTMLDivElement>(null);
  const [jumps, setJumps] = useState(0);
  useEffect(() => {
    if (jumps === 0) return;
    latestBox.current?.focus({ preventScroll: true });
    latestBox.current?.scrollIntoView({ block: 'nearest' });
  }, [jumps]);

  const failed = <ErrorText error={measurements.error ?? weights.error} />;
  if (!measurements.data || (weights.isPending && !weights.error)) {
    return measurements.error ? failed : <Loading label="Loading measurements" />;
  }
  const entries = measurements.data.measurements;
  /** A metric's values up to today, oldest first. */
  const series = (m: MetricKey): Point[] =>
    (m === 'weight'
      ? (weights.data?.weights ?? []).map((w) => ({ date: w.date, value: w.weight_kg }))
      : entries.flatMap((e) => (e[m] == null ? [] : [{ date: e.date, value: e[m] }]))
    )
      .filter((p) => p.date <= date)
      .sort((a, b) => a.date.localeCompare(b.date));

  const metric = picked ?? [...MEASURES, 'weight' as const].find((m) => series(m).length > 0) ?? 'bf_percent';
  const name = labelOf(metric);
  const all = series(metric);
  const latest = all.at(-1);
  const days = RANGES.find((r) => r.value === range)!.days;
  const points = days === null ? all : all.filter((p) => p.date >= addDays(date, -days));
  const [min, max] = [units.goal_weight_min_kg ?? null, units.goal_weight_max_kg ?? null];
  const goal = metric === 'weight' && (min !== null || max !== null) ? { min, max } : null;
  const none =
    metric !== 'weight'
      ? `No ${name.toLowerCase()} measurements yet.`
      : weights.data
        ? 'No weigh-ins yet.'
        : 'Your weigh-ins couldn’t be loaded.';

  return (
    <>
      {failed}
      <Columns>
        <div>
          <Section>
            <PickerRow
              title="Measurement"
              value={metric}
              options={METRICS.map((m) => ({ value: m, label: labelOf(m) }))}
              onChange={setPicked}
            />
            <div className="measure-chart">
              <div className="measure-latest" data-testid="measure-latest" ref={latestBox} tabIndex={-1}>
                {latest ? (
                  <>
                    <span className="visually-hidden">Latest {name}: </span>
                    <div className="value">{fmtValue(metric, latest.value, units)}</div>
                    <div className="day">{dayName(latest.date, date)}</div>
                  </>
                ) : (
                  <p>{none}</p>
                )}
              </div>
              {latest && (
                <>
                  <Segmented label="Range" value={range} options={RANGES} onChange={setRange} />
                  <MeasureChart metric={metric} points={points} goal={goal} units={units} />
                  {goal && <p className="measure-note">The band is your goal: {goalText(goal, units)}.</p>}
                </>
              )}
            </div>
          </Section>

          <Section header="Latest" footer="Weight is your weigh-ins, added in MacroTracker.">
            {METRICS.map((m) => {
              const newest = series(m).at(-1);
              return (
                <button
                  key={m}
                  type="button"
                  className="list-row measure-row"
                  aria-pressed={m === metric}
                  onClick={() => {
                    setPicked(m);
                    setJumps((n) => n + 1);
                  }}
                >
                  <span className="row-text">{labelOf(m)}</span>
                  <span className="row-value">
                    {newest
                      ? fmtValue(m, newest.value, units)
                      : m === 'weight' && !weights.data
                        ? '–'
                        : 'None'}
                  </span>
                  {m === metric && <Icon name="check" />}
                </button>
              );
            })}
          </Section>
        </div>
        <div>
          <Section header="All Entries">
            {entries.length === 0 && (
              <ListRow
                title="No entries yet."
                detail="Each day you add measurements shows here, newest first."
              />
            )}
            {[...entries]
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((e) => (
                <ListRow
                  key={e.date}
                  testId="measurement"
                  title={dayName(e.date, date)}
                  detail={MEASURES.flatMap((m) =>
                    e[m] == null ? [] : [`${LABELS[m]} ${fmtValue(m, e[m], units)}`],
                  ).join(' · ')}
                  onPress={() => onEdit(e.date)}
                />
              ))}
          </Section>
        </div>
      </Columns>
    </>
  );
}

interface Goal {
  min: number | null;
  max: number | null;
}

function goalText({ min, max }: Goal, u: FitSettings): string {
  const text = (kg: number) => fmtValue('weight', kg, u);
  if (min === null) return `up to ${text(max!)}`;
  return max === null ? `${text(min)} or more` : `${text(min)} – ${text(max)}`;
}

/** The values by date (spaced by days, not by entry), with the goal as a band behind them. */
function MeasureChart({
  metric,
  points,
  goal,
  units,
}: {
  metric: MetricKey;
  points: Point[];
  goal: Goal | null;
  units: FitSettings;
}) {
  if (points.length === 0) return <p className="measure-note">Nothing in this range.</p>;
  const [w, h, pad] = [600, 160, 10];
  const values = points.map((p) => p.value);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const shown = [...values, ...[goal?.min, goal?.max].filter((v) => v != null)];
  const [least, most] = [Math.min(...shown), Math.max(...shown)];
  const room = most === least ? Math.max(1, most * 0.05) : (most - least) * 0.1;
  const [bottom, top] = [least - room, most + room];
  const first = points[0]!;
  const last = points.at(-1)!;
  const span = daysBetween(first.date, last.date);
  const x = (p: Point) =>
    span === 0 ? w / 2 : pad + (daysBetween(first.date, p.date) / span) * (w - pad * 2);
  const y = (v: number) => h - ((v - bottom) / (top - bottom)) * h;
  const text = (v: number) => fmtValue(metric, v, units);
  const what = metric === 'weight' ? 'weigh-in' : 'measurement';
  const summary = [
    `${labelOf(metric)}: ${points.length} ${what}${points.length === 1 ? '' : 's'}`,
    points.length === 1
      ? ` on ${fmtDateYear(first.date)} (${text(first.value)})`
      : ` from ${fmtDateYear(first.date)} (${text(first.value)}) to ${fmtDateYear(last.date)} (${text(last.value)}); lowest ${text(low)}, highest ${text(high)}`,
    goal ? `. Goal ${goalText(goal, units)}.` : '.',
  ].join('');
  return (
    <figure className="line-chart">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={summary}>
        {goal && (
          <rect
            className="measure-goal"
            x={0}
            width={w}
            y={y(goal.max ?? top)}
            height={y(goal.min ?? bottom) - y(goal.max ?? top)}
          />
        )}
        <polyline
          points={points.map((p) => `${x(p)},${y(p.value)}`).join(' ')}
          vectorEffect="non-scaling-stroke"
        />
        {(points.length <= 40 ? points : [last]).map((p, i) => (
          <line
            // A day can have several weigh-ins.
            key={i}
            className="dot"
            x1={x(p)}
            x2={x(p)}
            y1={y(p.value)}
            y2={y(p.value)}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <figcaption className="chart-labels" aria-hidden="true">
        {points.length > 1 && <span>{fmtDateYear(first.date)}</span>}
        {points.length > 1 && (
          <span>
            {low < high && `${round(toDisplay(metric, low, units))} – `}
            {text(high)}
          </span>
        )}
        <span>{fmtDateYear(last.date)}</span>
      </figcaption>
    </figure>
  );
}

/** Adds a day's entry (`opened` null) or edits the one on that date. */
function EntrySheet({
  opened: openedDate,
  settings,
  onClose,
}: {
  opened: string | null;
  settings: FitSettings;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const invalidate = useInvalidateFitness();
  // A unit changed elsewhere must not change what the typed numbers mean.
  const [units] = useState(settings);
  const now = today();
  const [date, setDate] = useState(openedDate ?? now);
  /** Only what was typed; the other fields show the entry as it's stored now. `on` is the entry it was typed in. */
  const [typed, setTyped] = useState<Partial<Record<MeasureKey, { text: string; on?: string }>>>({});
  /** The date a moved entry couldn't be deleted from. */
  const [leftover, setLeftover] = useState<string | null>(null);
  const measurements = useQuery({ ...entriesQuery, refetchOnMount: 'always' });
  const entries = readNow(measurements)?.measurements;
  const on = (d: string) => entries?.find((e) => e.date === d);

  // One entry per date: a date that has one edits that one, and any other date moves the opened one.
  const opened = openedDate === null ? undefined : on(openedDate);
  const taken = on(date);
  const entry = taken ?? opened;
  const moving = !!entry && entry.date !== date;

  // A field emptied in one entry doesn't clear another's.
  const texts = Object.fromEntries(
    Object.entries(typed)
      .filter(([, t]) => t.text.trim() !== '' || t.on === entry?.date)
      .map(([m, t]) => [m, t.text]),
  ) as Partial<Record<MeasureKey, string>>;
  const shown = (m: MeasureKey, e = entry) =>
    e?.[m] == null ? '' : String(round(toDisplay(m, e[m], units)));
  const changed = MEASURES.filter((m) => texts[m] !== undefined && texts[m].trim() !== shown(m));
  const dirty = !leftover && (moving || changed.length > 0);
  const replaced = taken && taken !== opened ? changed.filter((m) => taken[m] != null) : [];
  const hasValue = MEASURES.some((m) => (changed.includes(m) ? texts[m]!.trim() !== '' : entry?.[m] != null));

  /** What was typed, as stored; throws when it can't be. */
  const read = (m: MeasureKey): number | null => {
    const text = texts[m]!.trim();
    if (text === '') return null;
    const n = parseDecimal(text);
    if (n === null) throw new Error(`${LABELS[m]}: enter a number`);
    if (n < 0) throw new Error(`${LABELS[m]}: can’t be less than 0`);
    const value = round(fromDisplay(m, n, units), 4);
    if (value > (m === 'bf_percent' ? 100 : 1000)) throw new Error(`${LABELS[m]}: that’s too much`);
    return value;
  };
  const invalid = (m: MeasureKey) => {
    if (!changed.includes(m)) return false;
    try {
      read(m);
      return false;
    } catch {
      return true;
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      if (leftover) return deleteOn(leftover);
      const values = Object.fromEntries(changed.map((m) => [m, read(m)]));
      const path = (d: string) => ({ params: { path: { date: d } } });
      if (entry && !moving) {
        await unwrap(api.PATCH('/fitness/v1/body-measurements/{date}', { ...path(date), body: values }));
        return;
      }
      // Setting a date clears what isn't sent: not over an entry that came from another device meanwhile.
      const fresh = await qc.fetchQuery({ ...entriesQuery, staleTime: 0 });
      if (fresh.measurements.some((e) => e.date === date)) {
        throw new Error(
          `${dayName(date, now)} has an entry since you opened this. Check it, then save again.`,
        );
      }
      const kept = Object.fromEntries(MEASURES.map((m) => [m, entry?.[m] ?? null]));
      await unwrap(
        api.PUT('/fitness/v1/body-measurements/{date}', { ...path(date), body: { ...kept, ...values } }),
      );
      // The old date's goes only once the new one is safe.
      if (!entry) return;
      try {
        await deleteOn(entry.date);
      } catch (e) {
        setLeftover(entry.date);
        throw e;
      }
    },
    // Also after an error: the entry may be on both dates.
    onSettled: invalidate,
  });
  const remove = useMutation({ mutationFn: deleteOn, onSettled: invalidate });
  const busy = save.isPending || remove.isPending;
  const gone =
    !leftover && openedDate !== null && !!entries && !opened && !busy && !save.isSuccess && !remove.isSuccess;
  const future = date > now;
  const canSave = !!entries && !gone && dirty && hasValue && isStatDate(date) && !future && !busy;

  useUnsaved(dirty);
  const close = async () => {
    if (busy) return;
    if (!dirty || (await confirm(DISCARD))) onClose();
  };
  const onDelete = async (d: string) => {
    if (busy) return;
    const yes = await confirm({
      title: `Delete the entry for ${dayName(d, now)}?`,
      action: 'Delete Entry',
      destructive: true,
    });
    if (!yes) return;
    save.reset();
    remove.mutate(d, { onSuccess: onClose });
  };

  return (
    <Sheet title={entry || openedDate ? 'Edit Entry' : 'New Entry'} onClose={() => void close()}>
      {!entries && (measurements.error ? <ErrorText error={measurements.error} /> : <Loading />)}
      {leftover && !busy && (
        <>
          <ErrorText
            error={`Saved on ${dayName(date, now)}, but the entry for ${dayName(leftover, now)} couldn’t be deleted.`}
          />
          <AppButton kind="filled" wide onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            Try Again
          </AppButton>
        </>
      )}
      {entries && (!leftover || busy) && (
        <form
          className="measure-form"
          noValidate
          inert={busy}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!canSave) return;
            remove.reset();
            save.mutate(undefined, { onSuccess: onClose });
          }}
        >
          <div>
            <Section>
              <FieldRow
                label="Date"
                type="date"
                max={now}
                value={date}
                aria-invalid={future || undefined}
                onChange={(e) => {
                  save.reset();
                  setDate(e.target.value);
                }}
              />
            </Section>
            <div role="status">
              {taken && taken !== opened && (
                <p className="list-footer">
                  {dayName(date, now)} already has an entry, so you’re editing that one.
                  {opened && ` The entry for ${dayName(opened.date, now)} stays as it was.`}
                  {replaced.length > 0 &&
                    ` Saving replaces ${replaced
                      .map((m) => `${LABELS[m]} ${fmtValue(m, taken[m]!, units)}`)
                      .join(', ')}.`}
                </p>
              )}
            </div>
          </div>
          {future && <ErrorText error="A future date can’t be saved." />}
          <Section
            footer={
              entry && !hasValue
                ? 'An entry needs at least one value. To remove it, use Delete Entry.'
                : 'Fill in only what you measured.'
            }
          >
            {MEASURES.map((m) => (
              <FieldRow
                key={m}
                label={LABELS[m]}
                suffix={unitOf(m, units)}
                placeholder="None"
                inputMode="decimal"
                autoComplete="off"
                value={texts[m] ?? shown(m)}
                aria-invalid={invalid(m) || undefined}
                onChange={(e) => {
                  save.reset();
                  setTyped((t) => ({ ...t, [m]: { text: e.target.value, on: entry?.date } }));
                }}
              />
            ))}
          </Section>
          <ErrorText error={gone ? 'This entry was deleted.' : (save.error ?? remove.error)} />
          <AppButton kind="filled" wide type="submit" disabled={!canSave}>
            {save.isPending ? 'Saving…' : 'Save'}
          </AppButton>
          {entry && (
            <Section>
              <ListRow title="Delete Entry" action destructive onPress={() => void onDelete(entry.date)} />
            </Section>
          )}
        </form>
      )}
    </Sheet>
  );
}

/** Deletes a date's entry; one that's already gone is fine. */
async function deleteOn(date: string) {
  try {
    await unwrap(api.DELETE('/fitness/v1/body-measurements/{date}', { params: { path: { date } } }));
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}
