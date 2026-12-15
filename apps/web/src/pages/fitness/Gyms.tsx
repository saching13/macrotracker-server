import { type Gym, gymLoader, plateLine } from '@macrotracker/shared/fitness';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon, OrbLoader, Section, Sheet } from '../../components/ui';
import { FitnessNav, settingsKey, useExerciseMap, useUnits } from './common';
import { ExercisePicker } from './ExercisePicker';

/*
 * Gyms (F7): each gym's bars, plates (with how many), dumbbells,
 * kettlebells and machine stacks, in the gym's unit. The active gym is what
 * targets and warm-ups round to, and what the plate lines on sets are worked
 * out for.
 */

export type GymOut = Schemas['FitGym'];
export const gymsKey = ['fitness', 'gyms'] as const;

export function useGyms() {
  return useQuery({ queryKey: gymsKey, queryFn: () => unwrap(api.GET('/fitness/v1/gyms')) });
}

/**
 * The gym a workout's sets are loaded at: its own, when still there. Only a
 * new workout (`isNew`) falls back to the active gym; a past one without a
 * gym (or whose gym was deleted) has none, as on the phone.
 */
export function useGymFor(gymId: string | null | undefined, { isNew }: { isNew: boolean }): GymOut | null {
  const gyms = useGyms();
  const own = gymId ? gyms.data?.gyms.find((x) => x.id === gymId) : undefined;
  if (own) return own;
  return isNew ? (gyms.data?.gyms.find((x) => x.id === gyms.data?.active_gym_id) ?? null) : null;
}

/** "20 + 2×(20, 5) kg" for a set, or null (no gym, no plate math for the exercise, no weight). */
export function setPlates(
  gym: Gym | null,
  exercise: { id: string; equipment: Schemas['FitExercise']['equipment'] } | undefined,
  kg: number | null | undefined,
): string | null {
  if (!gym || !exercise) return null;
  // The gym as the query holds it: the same object each render, so its loaders are reused.
  return plateLine(gymLoader(gym, { equipment: exercise.equipment, exercise_id: exercise.id }), kg);
}

export function GymsPage() {
  const gyms = useGyms();
  if (gyms.isPending) return <OrbLoader message="Loading gyms…" />;
  if (gyms.isError) return <p className="error">{gyms.error.message}</p>;
  const { gyms: list, active_gym_id } = gyms.data;
  return (
    <>
      <h1>Gyms</h1>
      <FitnessNav />
      <Section
        header="Your gyms"
        footer="Targets and warm-ups round to what the active gym can load, and barbell sets show the plates."
      >
        {list.map((g) => (
          <Link className="row" key={g.id} to="/fitness/gyms/$id" params={{ id: g.id }}>
            <span className="grow">
              <div className="name">{g.name}</div>
              <div className="secondary small">{summary(g)}</div>
            </span>
            {g.id === active_gym_id && <span className="badge">Active</span>}
            <span aria-hidden="true">›</span>
          </Link>
        ))}
        {list.length === 0 && <div className="row secondary">No gyms yet.</div>}
      </Section>
      <p className="actions">
        <Link className="button" to="/fitness/gyms/$id" params={{ id: 'new' }}>
          Add gym
        </Link>
      </p>
    </>
  );
}

function summary(g: GymOut): string {
  const parts: string[] = [];
  if (g.bars[0]) parts.push(`${g.bars[0].weight} ${g.unit} bar`);
  const plates = g.plates.reduce((n, p) => n + p.count, 0);
  if (plates) parts.push(`${plates} plates`);
  if (g.dumbbells.length) {
    parts.push(
      `dumbbells ${Math.min(...g.dumbbells.map((r) => r.min))}–${Math.max(...g.dumbbells.map((r) => r.max))}`,
    );
  }
  if (g.machines.length) parts.push(`${g.machines.length} machine${g.machines.length === 1 ? '' : 's'}`);
  return parts.join(', ') || 'No equipment yet';
}

type Unit = 'kg' | 'lb';

/** The editor's draft: text fields, parsed on save. */
interface Draft {
  name: string;
  unit: Unit;
  bars: { name: string; weight: string; exercise_ids: string[] }[];
  plates: { weight: string; unit: Unit; count: string }[];
  dumbbells: { min: string; max: string; step: string }[];
  kettlebells: string;
  machines: {
    id: string;
    name: string;
    min: string;
    max: string;
    step: string;
    pins: string;
    add_ons: string;
    exercise_ids: string[];
  }[];
  notes: string;
  active: boolean;
}

const starter = (unit: Unit): Draft => ({
  name: 'My gym',
  unit,
  bars: [{ name: 'Barbell', weight: unit === 'lb' ? '45' : '20', exercise_ids: [] }],
  plates: (unit === 'lb' ? [45, 35, 25, 10, 5, 2.5] : [25, 20, 15, 10, 5, 2.5, 1.25]).map((w) => ({
    weight: String(w),
    unit,
    count: '4',
  })),
  dumbbells: [unit === 'lb' ? { min: '5', max: '100', step: '5' } : { min: '2', max: '50', step: '2' }],
  kettlebells: '',
  machines: [],
  notes: '',
  active: true,
});

const list = (xs: readonly number[]) => xs.join(', ');

const draftOf = (g: GymOut, active: boolean): Draft => ({
  name: g.name,
  unit: g.unit,
  bars: g.bars.map((b) => ({ name: b.name, weight: String(b.weight), exercise_ids: b.exercise_ids })),
  plates: g.plates.map((p) => ({ weight: String(p.weight), unit: p.unit, count: String(p.count) })),
  dumbbells: g.dumbbells.map((r) => ({ min: String(r.min), max: String(r.max), step: String(r.step) })),
  kettlebells: list(g.kettlebells),
  machines: g.machines.map((m) => ({
    id: m.id,
    name: m.name,
    min: m.range ? String(m.range.min) : '',
    max: m.range ? String(m.range.max) : '',
    step: m.range ? String(m.range.step) : '',
    pins: list(m.stack),
    add_ons: list(m.add_ons),
    exercise_ids: m.exercise_ids,
  })),
  notes: g.notes ?? '',
  active,
});

const parse = (s: string, what: string): number => {
  const v = Number(s.trim().replace(',', '.'));
  if (s.trim() === '' || !Number.isFinite(v)) throw new Error(`${what}: enter a number`);
  return v;
};
const parseList = (s: string, what: string) =>
  s
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map((x) => parse(x, what));

/** The draft as the PUT body; throws with the first field that isn't a number. */
function bodyOf(d: Draft): Schemas['PutFitGym'] {
  return {
    name: d.name.trim(),
    unit: d.unit,
    bars: d.bars.map((b, i) => ({
      name: b.name.trim() || `Bar ${i + 1}`,
      weight: parse(b.weight, `Bar ${i + 1}`),
      exercise_ids: b.exercise_ids,
    })),
    plates: d.plates.map((p, i) => ({
      weight: parse(p.weight, `Plate ${i + 1}`),
      unit: p.unit,
      count: parse(p.count, `Plate ${i + 1} count`),
    })),
    dumbbells: d.dumbbells.map((r, i) => {
      const min = parse(r.min, `Dumbbells ${i + 1} from`);
      return {
        min,
        max: r.max.trim() ? parse(r.max, `Dumbbells ${i + 1} to`) : min,
        step: r.step.trim() ? parse(r.step, `Dumbbells ${i + 1} step`) : 1,
      };
    }),
    kettlebells: parseList(d.kettlebells, 'Kettlebells'),
    machines: d.machines.map((m, i) => {
      const what = m.name.trim() || `Machine ${i + 1}`;
      if (!m.min.trim() && !m.max.trim() && !m.pins.trim()) {
        throw new Error(`${what}: give its stack (from, to, step) or pins`);
      }
      return {
        id: m.id,
        name: what,
        stack: parseList(m.pins, `${what} pins`),
        range:
          m.min.trim() || m.max.trim()
            ? {
                min: parse(m.min, `${what} from`),
                max: parse(m.max, `${what} to`),
                step: parse(m.step || '5', `${what} step`),
              }
            : null,
        add_ons: parseList(m.add_ons, `${what} add-ons`),
        exercise_ids: m.exercise_ids,
      };
    }),
    notes: d.notes.trim() || null,
    active: d.active,
  };
}

export function GymEditPage() {
  const { id } = useParams({ from: '/fitness/gyms/$id' });
  const gyms = useGyms();
  const units = useUnits();
  if (gyms.isPending) return <OrbLoader message="Loading the gym…" />;
  if (gyms.isError) return <p className="error">{gyms.error.message}</p>;
  const existing = gyms.data.gyms.find((g) => g.id === id) ?? null;
  if (id !== 'new' && !existing) return <p className="error">No such gym.</p>;
  return (
    <GymEditor
      key={id}
      id={existing?.id ?? null}
      initial={
        existing ? draftOf(existing, gyms.data.active_gym_id === existing.id) : starter(units.unit_weight)
      }
    />
  );
}

function GymEditor({ id, initial }: { id: string | null; initial: Draft }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [d, setD] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [picking, setPicking] = useState<{ key: 'bars' | 'machines'; i: number } | null>(null);
  // A new gym's id, made once when the editor opens: a retried save replaces it, never duplicates it.
  const [gymId] = useState(() => id ?? newId());
  const titles = useExerciseMap([...d.bars, ...d.machines].flatMap((x) => x.exercise_ids));
  /** Lists an exercise on one bar or machine (taking it off any other), or unlists it. */
  const toggle = (key: 'bars' | 'machines', i: number, exerciseId: string) =>
    setD((x) => {
      const on = x[key][i]?.exercise_ids.includes(exerciseId) ?? false;
      const strip = <T extends { exercise_ids: string[] }>(xs: T[]) =>
        xs.map((y) => ({ ...y, exercise_ids: y.exercise_ids.filter((e) => e !== exerciseId) }));
      const next = { ...x, bars: strip(x.bars), machines: strip(x.machines) };
      if (on) return next;
      return {
        ...next,
        [key]: (next[key] as { exercise_ids: string[] }[]).map((y, j) =>
          j === i ? { ...y, exercise_ids: [...y.exercise_ids, exerciseId] } : y,
        ),
      };
    });
  const listed = (key: 'bars' | 'machines', i: number, ids: string[]) => (
    <div className="row chips">
      <span className="secondary small">Used for</span>
      {ids.map((e) => (
        <button
          key={e}
          type="button"
          className="chip"
          aria-label={`Unlist ${titles.get(e)?.title ?? e}`}
          onClick={() => toggle(key, i, e)}
        >
          {titles.get(e)?.title ?? e} ×
        </button>
      ))}
      <button type="button" className="chip" onClick={() => setPicking({ key, i })}>
        + Exercise
      </button>
    </div>
  );
  const done = async () => {
    await qc.invalidateQueries({ queryKey: gymsKey });
    await qc.invalidateQueries({ queryKey: settingsKey });
    await qc.invalidateQueries({ queryKey: ['fitness'] });
    await navigate({ to: '/fitness/gyms' });
  };
  const save = useMutation({
    mutationFn: (body: Schemas['PutFitGym']) =>
      id
        ? unwrap(api.PUT('/fitness/v1/gyms/{id}', { params: { path: { id } }, body }))
        : unwrap(api.POST('/fitness/v1/gyms', { body: { ...body, id: gymId } })),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/fitness/v1/gyms/{id}', { params: { path: { id: id! } } })),
    onSuccess: done,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      save.mutate(bodyOf(d));
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x));
    }
  };

  type Lists = 'bars' | 'plates' | 'dumbbells' | 'machines';
  const update = <K extends Lists>(key: K, i: number, patch: Partial<Draft[K][number]>) =>
    setD((x) => ({ ...x, [key]: (x[key] as object[]).map((y, j) => (j === i ? { ...y, ...patch } : y)) }));
  const drop = (key: Lists, i: number) =>
    setD((x) => ({ ...x, [key]: (x[key] as unknown[]).filter((_, j) => j !== i) }));
  const field = (label: string, value: string, onChange: (v: string) => void, numeric = true) => (
    <input
      className="input compact"
      aria-label={label}
      placeholder={label}
      inputMode={numeric ? 'decimal' : 'text'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  const removeButton = (label: string, onClick: () => void) => (
    <button className="icon-button" type="button" aria-label={`Remove ${label}`} onClick={onClick}>
      <Icon name="close" />
    </button>
  );
  const u = d.unit;

  return (
    <>
      <form onSubmit={submit}>
        <h1>{id ? 'Edit gym' : 'New gym'}</h1>
        <FitnessNav />
        <Section>
          <label className="row">
            <span className="grow">Name</span>
            <input
              className="input"
              aria-label="Name"
              value={d.name}
              onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))}
            />
          </label>
          <div className="row">
            <span className="grow">Unit</span>
            <div className="segmented" role="group" aria-label="Gym unit">
              {(['kg', 'lb'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={u === v}
                  onClick={() => setD((x) => ({ ...x, unit: v }))}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
          <label className="row">
            <span className="grow">Active gym (targets round to it)</span>
            <input
              type="checkbox"
              className="switch"
              role="switch"
              checked={d.active}
              onChange={(e) => setD((x) => ({ ...x, active: e.target.checked }))}
            />
          </label>
        </Section>

        <Section
          header={`Bars (${u})`}
          footer="The first bar is the default for barbell exercises; another bar (a trap bar, a leg press sled) is used for the exercises it lists."
        >
          {d.bars.map((b, i) => (
            <div className="set-grid-row" key={i}>
              {field(`Bar ${i + 1} name`, b.name, (name) => update('bars', i, { name }), false)}
              {field(`Bar ${i + 1} weight`, b.weight, (weight) => update('bars', i, { weight }))}
              {removeButton(`bar ${i + 1}`, () => drop('bars', i))}
            </div>
          ))}
          {d.bars.map((b, i) => (
            <div key={i}>
              <div className="row secondary small">{b.name || `Bar ${i + 1}`}</div>
              {listed('bars', i, b.exercise_ids)}
            </div>
          ))}
          <button
            className="row"
            type="button"
            onClick={() =>
              setD((x) => ({
                ...x,
                bars: [...x.bars, { name: '', weight: u === 'lb' ? '45' : '20', exercise_ids: [] }],
              }))
            }
          >
            + Add bar
          </button>
        </Section>

        <Section
          header="Plates"
          footer="How many of each the gym has. Plates load in pairs: an odd one out isn’t used."
        >
          {d.plates.map((p, i) => (
            <div className="set-grid-row" key={i}>
              {field(`Plate ${i + 1} weight`, p.weight, (weight) => update('plates', i, { weight }))}
              <select
                className="input compact"
                aria-label={`Plate ${i + 1} unit`}
                value={p.unit}
                onChange={(e) => update('plates', i, { unit: e.target.value as Unit })}
              >
                <option value="kg">kg</option>
                <option value="lb">lb</option>
              </select>
              {field(`Plate ${i + 1} count`, p.count, (count) => update('plates', i, { count }))}
              {removeButton(`plate ${i + 1}`, () => drop('plates', i))}
            </div>
          ))}
          <button
            className="row"
            type="button"
            onClick={() =>
              setD((x) => ({ ...x, plates: [...x.plates, { weight: '', unit: u, count: '2' }] }))
            }
          >
            + Add plate
          </button>
        </Section>

        <Section header={`Dumbbells (${u})`} footer="Runs from, to, by step; one dumbbell is from = to.">
          {d.dumbbells.map((r, i) => (
            <div className="set-grid-row" key={i}>
              {field(`Dumbbells ${i + 1} from`, r.min, (min) => update('dumbbells', i, { min }))}
              {field(`Dumbbells ${i + 1} to`, r.max, (max) => update('dumbbells', i, { max }))}
              {field(`Dumbbells ${i + 1} step`, r.step, (step) => update('dumbbells', i, { step }))}
              {removeButton(`dumbbells ${i + 1}`, () => drop('dumbbells', i))}
            </div>
          ))}
          <button
            className="row"
            type="button"
            onClick={() =>
              setD((x) => ({
                ...x,
                dumbbells: [...x.dumbbells, { min: '', max: '', step: u === 'lb' ? '5' : '2' }],
              }))
            }
          >
            + Add dumbbells
          </button>
        </Section>

        <Section header={`Kettlebells (${u})`}>
          <div className="set-grid-row">
            {field('Kettlebells', d.kettlebells, (kettlebells) => setD((x) => ({ ...x, kettlebells })))}
          </div>
        </Section>

        <Section
          header={`Machines (${u})`}
          footer="A stack from, to, by step, or its pins; add-ons add to any pin. A machine is used for the exercises it lists."
        >
          {d.machines.map((m, i) => (
            <div key={m.id}>
              <div className="set-grid-row">
                {field(`Machine ${i + 1} name`, m.name, (name) => update('machines', i, { name }), false)}
                {removeButton(`machine ${i + 1}`, () => drop('machines', i))}
              </div>
              <div className="set-grid-row">
                {field(`Machine ${i + 1} from`, m.min, (min) => update('machines', i, { min }))}
                {field(`Machine ${i + 1} to`, m.max, (max) => update('machines', i, { max }))}
                {field(`Machine ${i + 1} step`, m.step, (step) => update('machines', i, { step }))}
              </div>
              <div className="set-grid-row">
                {field(`Machine ${i + 1} pins`, m.pins, (pins) => update('machines', i, { pins }))}
                {field(`Machine ${i + 1} add-ons`, m.add_ons, (add_ons) =>
                  update('machines', i, { add_ons }),
                )}
              </div>
              {listed('machines', i, m.exercise_ids)}
            </div>
          ))}
          <button
            className="row"
            type="button"
            onClick={() =>
              setD((x) => ({
                ...x,
                machines: [
                  ...x.machines,
                  {
                    id: newId(),
                    name: '',
                    min: '',
                    max: '',
                    step: '',
                    pins: '',
                    add_ons: '',
                    exercise_ids: [],
                  },
                ],
              }))
            }
          >
            + Add machine
          </button>
        </Section>

        <Section header="Notes">
          <textarea
            className="input"
            aria-label="Notes"
            value={d.notes}
            onChange={(e) => setD((x) => ({ ...x, notes: e.target.value }))}
          />
        </Section>

        {(error ?? save.error?.message ?? remove.error?.message) && (
          <p className="error" role="alert">
            {error ?? save.error?.message ?? remove.error?.message}
          </p>
        )}
        <p className="actions">
          <button className="button" type="submit" disabled={save.isPending}>
            Save
          </button>
          {id &&
            (confirming ? (
              <button
                className="button danger"
                type="button"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete for good
              </button>
            ) : (
              <button className="button danger" type="button" onClick={() => setConfirming(true)}>
                Delete
              </button>
            ))}
        </p>
      </form>
      {picking && (
        <Sheet title="List an exercise" onClose={() => setPicking(null)}>
          <ExercisePicker
            onPick={(e) => {
              toggle(picking.key, picking.i, e.id);
              setPicking(null);
            }}
          />
        </Sheet>
      )}
    </>
  );
}
