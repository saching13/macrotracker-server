import { addDays, CIRCUMFERENCES } from '@macrotracker/shared/fitness';
import {
  cmToDisplayLength,
  displayLengthToCm,
  displayToKg,
  kgToDisplay,
  massLabel,
} from '@macrotracker/shared/units';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, ApiError, type Schemas, unwrap } from '../../api/client';
import { LineChart } from '../../components/charts';
import { Icon, OrbLoader, Section, Sheet } from '../../components/ui';
import { today } from '../../format';
import {
  type FitSettings,
  fmtDate,
  fmtDateYear,
  fmtWeight,
  FitnessNav,
  inputText,
  inputValue,
  label,
  parseDecimal,
  type StoredInput,
  storedInput,
  useInvalidateFitness,
  useUnits,
} from './common';

type Measurement = Schemas['FitBodyMeasurement'];
type MetricKey = 'bf_percent' | 'lean_mass_kg' | (typeof CIRCUMFERENCES)[number];
const METRICS: MetricKey[] = ['bf_percent', 'lean_mass_kg', ...CIRCUMFERENCES];

/** units.ts keys lengths by the mass unit ('lb' → inches); fitness has its own length unit. */
const lengthKey = (u: FitSettings) => (u.unit_length === 'in' ? 'lb' : 'kg');
const lengthLabel = (u: FitSettings) => u.unit_length;

const metricLabel = (m: MetricKey) =>
  m === 'bf_percent' ? 'Body fat' : m === 'lean_mass_kg' ? 'Lean body mass' : label(m.replace(/_cm$/, ''));

function display(m: MetricKey, v: number, u: FitSettings): number {
  if (m === 'bf_percent') return v;
  if (m === 'lean_mass_kg') return kgToDisplay(v, u.unit_weight);
  return cmToDisplayLength(v, lengthKey(u));
}
function stored(m: MetricKey, v: number, u: FitSettings): number {
  if (m === 'bf_percent') return v;
  if (m === 'lean_mass_kg') return displayToKg(v, u.unit_weight);
  return displayLengthToCm(v, lengthKey(u));
}
const unitOf = (m: MetricKey, u: FitSettings) =>
  m === 'bf_percent' ? '%' : m === 'lean_mass_kg' ? massLabel(u.unit_weight) : lengthLabel(u);
const fmt = (m: MetricKey, v: number, u: FitSettings) =>
  `${Math.round(display(m, v, u) * 10) / 10} ${unitOf(m, u)}`;

const RANGES = [
  { key: '3m', label: '3 months', days: 91 },
  { key: '1y', label: 'Year', days: 365 },
  { key: 'all', label: 'All time', days: 365 * 30 },
] as const;

export function MeasuresPage() {
  const units = useUnits();
  const date = today();
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('1y');
  const [metric, setMetric] = useState<MetricKey>('waist_cm');
  const [editing, setEditing] = useState<Measurement | 'new' | null>(null);
  const from = addDays(date, -RANGES.find((r) => r.key === range)!.days + 1);
  const measurements = useQuery({
    queryKey: ['fitness', 'body', from, date],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/body-measurements', { params: { query: { from, to: date } } })),
  });
  const weights = useQuery({
    queryKey: ['weights', from, date],
    queryFn: () => unwrap(api.GET('/macro/v1/weights', { params: { query: { from, to: date } } })),
  });
  const list = [...(measurements.data?.measurements ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const points = list
    .filter((m) => m[metric] != null)
    .map((m) => ({ key: m.id, label: fmtDate(m.date).slice(5), value: display(metric, m[metric]!, units) }));
  const weightPoints = (weights.data?.weights ?? []).map((w) => ({
    key: w.id,
    label: fmtDate(w.date).slice(5),
    value: kgToDisplay(w.weight_kg, units.unit_weight),
  }));
  const goal =
    units.goal_weight_min_kg != null || units.goal_weight_max_kg != null
      ? `Goal ${[units.goal_weight_min_kg, units.goal_weight_max_kg]
          .map((g) => (g == null ? '…' : fmtWeight(g, units.unit_weight)))
          .join(' – ')}`
      : undefined;

  return (
    <>
      <h1>Measures</h1>
      <FitnessNav />
      <div className="row wrap plain-row">
        <div className="segmented" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button key={r.key} type="button" aria-pressed={range === r.key} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <Section
        header="Body weight"
        footer={
          goal ? `${goal}. Weigh-ins come from your macro diary.` : 'Weigh-ins come from your macro diary.'
        }
      >
        {weights.isPending ? (
          <OrbLoader />
        ) : (
          <LineChart
            name="Body weight"
            points={weightPoints}
            format={(v) => `${Math.round(v * 10) / 10} ${massLabel(units.unit_weight)}`}
          />
        )}
        <Link className="row" to="/weight">
          <span className="grow">Log or edit weigh-ins</span>
          <span aria-hidden="true">›</span>
        </Link>
      </Section>

      <Section header="Measurements">
        <div className="row">
          <select
            className="input compact"
            aria-label="Measurement"
            value={metric}
            onChange={(e) => setMetric(e.target.value as MetricKey)}
          >
            {METRICS.map((m) => (
              <option key={m} value={m}>
                {metricLabel(m)}
              </option>
            ))}
          </select>
        </div>
        {measurements.isPending ? (
          <OrbLoader />
        ) : (
          <LineChart
            name={metricLabel(metric)}
            points={points}
            format={(v) => `${Math.round(v * 10) / 10} ${unitOf(metric, units)}`}
          />
        )}
      </Section>

      <p>
        <button className="button wide" type="button" onClick={() => setEditing('new')}>
          <Icon name="add" /> Add measurement
        </button>
      </p>

      <Section header="History">
        {[...list].reverse().map((m) => {
          const filled = METRICS.filter((k) => m[k] != null);
          return (
            <button
              key={m.id}
              className="row"
              type="button"
              onClick={() => setEditing(m)}
              data-testid="measurement"
            >
              <span className="grow">
                <div className="name">{fmtDateYear(m.date)}</div>
                <div className="secondary small">
                  {filled
                    .slice(0, 3)
                    .map((k) => `${metricLabel(k)} ${fmt(k, m[k]!, units)}`)
                    .join(' · ')}
                  {filled.length > 3 && ` · +${filled.length - 3} more`}
                </div>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          );
        })}
        {measurements.isSuccess && list.length === 0 && (
          <div className="row secondary">No measurements in this range.</div>
        )}
      </Section>
      {editing && (
        <MeasurementSheet measurement={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function MeasurementSheet({
  measurement,
  onClose,
}: {
  measurement: Measurement | null;
  onClose: () => void;
}) {
  const units = useUnits();
  const invalidate = useInvalidateFitness();
  const [date, setDate] = useState(measurement?.date ?? today());
  // Untouched values go back exactly as stored: only edited ones are converted (no lb/in drift).
  const [values, setValues] = useState<Record<MetricKey, StoredInput>>(
    () =>
      Object.fromEntries(METRICS.map((m) => [m, storedInput(measurement?.[m])])) as Record<
        MetricKey,
        StoredInput
      >,
  );
  const [confirmReplace, setConfirmReplace] = useState(false);
  const parsed = Object.fromEntries(
    METRICS.map((m) => [
      m,
      inputValue(values[m], (t) => {
        const n = parseDecimal(t);
        return n == null ? null : stored(m, n, units);
      }),
    ]),
  ) as Record<MetricKey, number | null>;
  const any = METRICS.some((m) => parsed[m] != null);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const moving = date !== measurement?.date;
  // A measurement is one per date: saving onto a date that has one replaces it.
  const existing = useQuery({
    queryKey: ['fitness', 'body', 'date', date],
    queryFn: async () => {
      try {
        return await unwrap(api.GET('/fitness/v1/body-measurements/{date}', { params: { path: { date } } }));
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    enabled: moving && validDate,
  });
  const conflict = moving && existing.data != null;
  const save = useMutation({
    mutationFn: async () => {
      const saved = await unwrap(
        api.PUT('/fitness/v1/body-measurements/{date}', { params: { path: { date } }, body: parsed }),
      );
      // Moved to a new date: drop the old one only once the new one is safe.
      if (measurement && measurement.date !== date)
        await unwrap(
          api.DELETE('/fitness/v1/body-measurements/{date}', {
            params: { path: { date: measurement.date } },
          }),
        );
      return saved;
    },
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/fitness/v1/body-measurements/{date}', { params: { path: { date: measurement!.date } } }),
      ),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  const show = (m: MetricKey) => (v: number) => String(Math.round(display(m, v, units) * 100) / 100);
  return (
    <Sheet title={measurement ? 'Edit measurement' : 'Add measurement'} onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!any || (moving && existing.isFetching)) return;
          if (conflict && !confirmReplace) setConfirmReplace(true);
          else save.mutate();
        }}
      >
        <label className="field">
          <span>Date</span>
          <input
            className="input"
            type="date"
            required
            value={date}
            max={today()}
            onChange={(e) => {
              setDate(e.target.value);
              setConfirmReplace(false);
            }}
          />
        </label>
        <div className="measure-grid">
          {METRICS.map((m) => (
            <label className="field" key={m}>
              <span>
                {metricLabel(m)} ({unitOf(m, units)})
              </span>
              <input
                className="input"
                inputMode="decimal"
                value={inputText(values[m], show(m))}
                onChange={(e) => setValues({ ...values, [m]: { ...values[m], text: e.target.value } })}
              />
            </label>
          ))}
        </div>
        {conflict && (
          <p
            className={confirmReplace ? 'error' : 'secondary small'}
            role="status"
            data-testid="replace-warning"
          >
            {confirmReplace
              ? `${fmtDateYear(date)} already has a measurement. Replace it with these values?`
              : `${fmtDateYear(date)} already has a measurement; saving replaces it.`}
          </p>
        )}
        {(save.error ?? remove.error) && <p className="error">{(save.error ?? remove.error)!.message}</p>}
        <p className="actions">
          <button
            className="button"
            type="submit"
            disabled={!any || save.isPending || (moving && existing.isFetching)}
          >
            {confirmReplace ? 'Replace' : 'Save'}
          </button>
          {measurement && (
            <button className="button danger" type="button" onClick={() => remove.mutate()}>
              Delete
            </button>
          )}
        </p>
      </form>
    </Sheet>
  );
}
