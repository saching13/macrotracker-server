import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../components/ui';
import {
  Editor,
  FieldRow,
  ListRow,
  Section,
  Segmented,
  Sheet,
  SwitchRow,
  useConfirm,
  useLeave,
} from '../../ui';
import { parseDecimal, parseWhole, unreadable, useExerciseLookup, useInvalidateFitness } from './common';
import { ExercisePicker } from './ExercisePicker';
import './gyms.css';
import type { GymOut } from './Gyms';
import { CellInput, SetCell } from './SetTable';

type Unit = 'kg' | 'lb';
const UNITS = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const;

/** The editor's draft: text fields, parsed on save. Keys stay with their row when another is removed. */
interface Draft {
  name: string;
  unit: Unit;
  bars: { key: string; name: string; weight: string; exercise_ids: string[] }[];
  plates: { key: string; weight: string; unit: Unit; count: string }[];
  dumbbells: { key: string; min: string; max: string; step: string }[];
  kettlebells: string;
  machines: {
    /** The machine's id. */
    key: string;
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
type Lists = 'bars' | 'plates' | 'dumbbells' | 'machines';
/** The lists whose rows name the exercises they're used for. */
type Listing = 'bars' | 'machines';

const starter = (unit: Unit): Draft => ({
  name: 'My gym',
  unit,
  bars: [{ key: newId(), name: 'Barbell', weight: unit === 'lb' ? '45' : '20', exercise_ids: [] }],
  plates: (unit === 'lb' ? [45, 35, 25, 10, 5, 2.5] : [25, 20, 15, 10, 5, 2.5, 1.25]).map((w) => ({
    key: newId(),
    weight: String(w),
    unit,
    count: '4',
  })),
  dumbbells: [
    {
      key: newId(),
      ...(unit === 'lb' ? { min: '5', max: '100', step: '5' } : { min: '2', max: '50', step: '2' }),
    },
  ],
  kettlebells: '',
  machines: [],
  notes: '',
  active: true,
});

const joined = (xs: readonly number[]) => xs.join(', ');

const draftOf = (g: GymOut, active: boolean): Draft => ({
  name: g.name,
  unit: g.unit,
  bars: g.bars.map((b) => ({
    key: newId(),
    name: b.name,
    weight: String(b.weight),
    exercise_ids: b.exercise_ids,
  })),
  plates: g.plates.map((p) => ({
    key: newId(),
    weight: String(p.weight),
    unit: p.unit,
    count: String(p.count),
  })),
  dumbbells: g.dumbbells.map((r) => ({
    key: newId(),
    min: String(r.min),
    max: String(r.max),
    step: String(r.step),
  })),
  kettlebells: joined(g.kettlebells),
  machines: g.machines.map((m) => ({
    key: m.id,
    name: m.name,
    min: m.range ? String(m.range.min) : '',
    max: m.range ? String(m.range.max) : '',
    step: m.range ? String(m.range.step) : '',
    pins: joined(m.stack),
    add_ons: joined(m.add_ons),
    exercise_ids: m.exercise_ids,
  })),
  notes: g.notes ?? '',
  active,
});

const parse = (s: string, what: string): number => {
  const v = parseDecimal(s);
  if (v === null) throw new Error(`${what}: enter a number`);
  if (v < 0) throw new Error(`${what}: can’t be less than 0`);
  return v;
};
const parseCount = (s: string, what: string): number => {
  const v = parse(s, what);
  if (!Number.isInteger(v)) throw new Error(`${what}: enter a whole number`);
  return v;
};
const items = (s: string) => s.split(/[,;\s]+/).filter(Boolean);
const parseList = (s: string, what: string) => items(s).map((x) => parse(x, what));

const hasRange = (m: Draft['machines'][number]) => !!(m.min.trim() || m.max.trim());

/** The draft as the PUT body; throws naming the first field that can't be read. */
function bodyOf(d: Draft): Schemas['PutFitGym'] {
  if (!d.name.trim()) throw new Error('Give the gym a name');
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
      count: parseCount(p.count, `Plate ${i + 1} count`),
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
      if (!hasRange(m) && !m.pins.trim()) {
        throw new Error(`${what}: give its stack (from, to, step) or pins`);
      }
      // Read even when only pins are given, so a step that can't be read isn't dropped unsaid.
      const step = m.step.trim() ? parse(m.step, `${what} step`) : 5;
      return {
        id: m.key,
        name: what,
        stack: parseList(m.pins, `${what} pins`),
        range: hasRange(m)
          ? { min: parse(m.min, `${what} from`), max: parse(m.max, `${what} to`), step }
          : null,
        add_ons: parseList(m.add_ons, `${what} add-ons`),
        exercise_ids: m.exercise_ids,
      };
    }),
    notes: d.notes.trim() || null,
    active: d.active,
  };
}

const badList = (s: string) => items(s).some((x) => unreadable(x, parseDecimal));
const labeled = (name: string) => `[aria-label="${name}"]`;
const row = (testId: string) => `[data-testid="${testId}"]`;

/** Adds a gym (`gym` null, from a standard bar and plate set) or edits one. */
export function GymEditor({ gym, active, unit }: { gym: GymOut | null; active: boolean; unit: Unit }) {
  const confirm = useConfirm();
  const invalidate = useInvalidateFitness();
  const leave = useLeave('/fitness/gyms');
  // As it was when the editor opened, to tell what changed.
  const [base] = useState(() => (gym ? draftOf(gym, active) : starter(unit)));
  const [d, setD] = useState(base);
  const [picking, setPicking] = useState<{ list: Listing; key: string } | null>(null);
  // A new gym's id, made once when the editor opens: a retried save replaces it, never duplicates it.
  const [newGymId] = useState(newId);
  const { exercises, settled } = useExerciseLookup([...d.bars, ...d.machines].flatMap((x) => x.exercise_ids));
  const titleOf = (id: string) => exercises.get(id)?.title ?? (settled(id) ? id : '…');

  // Adding or removing a row moves the focus once the change is on the page.
  const box = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    box.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  }, [d]);

  const save = useMutation({
    // Reads the draft here, so a field that can't be read is an error like the server's.
    mutationFn: async () => {
      const body = bodyOf(d);
      return gym
        ? unwrap(api.PUT('/fitness/v1/gyms/{id}', { params: { path: { id: gym.id } }, body }))
        : unwrap(api.POST('/fitness/v1/gyms', { body: { ...body, id: newGymId } }));
    },
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/fitness/v1/gyms/{id}', { params: { path: { id } } })),
    onSuccess: invalidate,
  });
  const onSave = () => {
    remove.reset();
    save.mutate(undefined, { onSuccess: leave });
  };
  const onDelete = async (g: GymOut) => {
    if (save.isPending || remove.isPending) return;
    const yes = await confirm({
      title: `Delete “${g.name}”?`,
      message: 'Workouts done there are kept.',
      action: 'Delete Gym',
      destructive: true,
    });
    if (!yes) return;
    save.reset();
    remove.mutate(g.id, { onSuccess: leave });
  };

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const update = <K extends Lists>(list: K, key: string, patch: Partial<Draft[K][number]>) =>
    setD((x) => ({
      ...x,
      [list]: (x[list] as { key: string }[]).map((y) => (y.key === key ? { ...y, ...patch } : y)),
    }));
  const add = <K extends Lists>(list: K, item: Draft[K][number], focus: string) => {
    focusNext.current = labeled(focus);
    setD((x) => ({ ...x, [list]: [...x[list], item] }));
  };
  const drop = (list: Lists, key: string, focus: string) => {
    focusNext.current = focus;
    setD((x) => ({ ...x, [list]: (x[list] as { key: string }[]).filter((y) => y.key !== key) }));
  };
  /** Lists an exercise on one bar or machine, taking it off any other; on none with `to` null. */
  const listOn = (to: { list: Listing; key: string } | null, exerciseId: string) =>
    setD((x) => {
      const move = <T extends { key: string; exercise_ids: string[] }>(list: Listing, xs: T[]) =>
        xs.map((y) => {
          const here = to?.list === list && to.key === y.key;
          if (here && y.exercise_ids.includes(exerciseId)) return y;
          const others = y.exercise_ids.filter((e) => e !== exerciseId);
          return { ...y, exercise_ids: here ? [...others, exerciseId] : others };
        });
      return { ...x, bars: move('bars', x.bars), machines: move('machines', x.machines) };
    });

  const u = d.unit;
  // What's missing is marked once a save found it so; what can't be read, at once.
  const tried = save.isError;
  const bad = (text: string, required = false) =>
    unreadable(text, parseDecimal) || (tried && required && !text.trim());

  /** The exercises a bar or machine is used for. */
  const usedFor = (list: Listing, key: string, ids: string[], none: string) => [
    <ListRow key="used-for" title="Used For" detail={none} />,
    ...ids.map((e) => (
      <ListRow
        key={e}
        title={titleOf(e)}
        trailing={
          <button
            type="button"
            className="icon-button"
            aria-label={`Unlist ${titleOf(e)}`}
            onClick={() => {
              focusNext.current = row(`list-on-${key}`);
              listOn(null, e);
            }}
          >
            <Icon name="close" />
          </button>
        }
      />
    )),
    <ListRow
      key="add"
      title="Add Exercise"
      action
      testId={`list-on-${key}`}
      onPress={() => setPicking({ list, key })}
    />,
  ];
  /** The end of a plate's or dumbbell run's line. The focus goes to the next line's button, or to Add. */
  const removeCell = (list: 'plates' | 'dumbbells', what: string, i: number) => (
    <td className="remove-cell">
      <button
        type="button"
        className="icon-button"
        aria-label={`Remove ${what} ${i + 1}`}
        onClick={() => {
          const left = d[list].length - 1;
          drop(
            list,
            d[list][i]!.key,
            left ? labeled(`Remove ${what} ${Math.min(i + 1, left)}`) : row(`add-${list}`),
          );
        }}
      >
        <Icon name="close" />
      </button>
    </td>
  );

  return (
    <>
      <Editor
        title={gym ? 'Edit Gym' : 'New Gym'}
        dirty={JSON.stringify(d) !== JSON.stringify(base)}
        canSave={!remove.isPending}
        busy={save.isPending}
        onSave={onSave}
        cancelTo="/fitness/gyms"
        error={save.error ?? remove.error}
      >
        <div className="page-body narrow gym-editor" ref={box}>
          <Section>
            <FieldRow
              label="Name"
              value={d.name}
              aria-invalid={(tried && !d.name.trim()) || undefined}
              onChange={(e) => set({ name: e.target.value })}
            />
            <div className="list-row">
              <span className="row-text">Unit</span>
              <Segmented label="Gym unit" value={u} options={UNITS} onChange={(v) => set({ unit: v })} />
            </div>
            <SwitchRow
              title="Active Gym"
              detail="Targets and warm-ups round to what it can load"
              value={d.active}
              onChange={(on) => set({ active: on })}
            />
          </Section>

          {d.bars.map((b, i) => (
            <Section key={b.key} header={`Bar ${i + 1}`}>
              <FieldRow
                label="Name"
                aria-label={`Bar ${i + 1} name`}
                placeholder={`Bar ${i + 1}`}
                value={b.name}
                onChange={(e) => update('bars', b.key, { name: e.target.value })}
              />
              <FieldRow
                label="Weight"
                aria-label={`Bar ${i + 1} weight`}
                suffix={u}
                inputMode="decimal"
                value={b.weight}
                aria-invalid={bad(b.weight, true) || undefined}
                onChange={(e) => update('bars', b.key, { weight: e.target.value })}
              />
              {usedFor(
                'bars',
                b.key,
                b.exercise_ids,
                i === 0 ? 'Barbell exercises that aren’t listed elsewhere' : 'Only the exercises listed here',
              )}
              <ListRow
                title={`Remove Bar ${i + 1}`}
                destructive
                onPress={() => drop('bars', b.key, row('add-bars'))}
              />
            </Section>
          ))}
          <Section footer="The first bar is the default for barbell exercises; another bar (a trap bar, a leg press sled) is used for the exercises it lists.">
            <ListRow
              title="Add Bar"
              action
              testId="add-bars"
              onPress={() =>
                add(
                  'bars',
                  { key: newId(), name: '', weight: u === 'lb' ? '45' : '20', exercise_ids: [] },
                  `Bar ${d.bars.length + 1} name`,
                )
              }
            />
          </Section>

          <Section
            header="Plates"
            footer="How many of each the gym has. Plates load in pairs: an odd one out isn’t used."
          >
            {d.plates.length > 0 && (
              <Lines label="Plates" headers={['Weight', 'Unit', 'Count']}>
                {d.plates.map((p, i) => (
                  <tr key={p.key}>
                    <SetCell header="Weight">
                      <CellInput
                        label={`Plate ${i + 1} weight`}
                        inputMode="decimal"
                        value={p.weight}
                        bad={bad(p.weight, true)}
                        onChange={(weight) => update('plates', p.key, { weight })}
                      />
                    </SetCell>
                    <SetCell header="Unit">
                      <select
                        className="cell"
                        aria-label={`Plate ${i + 1} unit`}
                        value={p.unit}
                        onChange={(e) => update('plates', p.key, { unit: e.target.value as Unit })}
                      >
                        {UNITS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </SetCell>
                    <SetCell header="Count">
                      <CellInput
                        label={`Plate ${i + 1} count`}
                        inputMode="numeric"
                        value={p.count}
                        bad={unreadable(p.count, parseWhole) || bad(p.count, true)}
                        onChange={(count) => update('plates', p.key, { count })}
                      />
                    </SetCell>
                    {removeCell('plates', 'plate', i)}
                  </tr>
                ))}
              </Lines>
            )}
            <ListRow
              title="Add Plate"
              action
              testId="add-plates"
              onPress={() =>
                add(
                  'plates',
                  { key: newId(), weight: '', unit: u, count: '2' },
                  `Plate ${d.plates.length + 1} weight`,
                )
              }
            />
          </Section>

          <Section header={`Dumbbells (${u})`} footer="Runs from, to, by step; one dumbbell is from = to.">
            {d.dumbbells.length > 0 && (
              <Lines label="Dumbbells" headers={['From', 'To', 'Step']}>
                {d.dumbbells.map((r, i) => (
                  <tr key={r.key}>
                    <SetCell header="From">
                      <CellInput
                        label={`Dumbbells ${i + 1} from`}
                        inputMode="decimal"
                        value={r.min}
                        bad={bad(r.min, true)}
                        onChange={(min) => update('dumbbells', r.key, { min })}
                      />
                    </SetCell>
                    <SetCell header="To">
                      <CellInput
                        label={`Dumbbells ${i + 1} to`}
                        inputMode="decimal"
                        value={r.max}
                        bad={bad(r.max)}
                        onChange={(max) => update('dumbbells', r.key, { max })}
                      />
                    </SetCell>
                    <SetCell header="Step">
                      <CellInput
                        label={`Dumbbells ${i + 1} step`}
                        inputMode="decimal"
                        value={r.step}
                        bad={bad(r.step)}
                        onChange={(step) => update('dumbbells', r.key, { step })}
                      />
                    </SetCell>
                    {removeCell('dumbbells', 'dumbbells', i)}
                  </tr>
                ))}
              </Lines>
            )}
            <ListRow
              title="Add Dumbbells"
              action
              testId="add-dumbbells"
              onPress={() =>
                add(
                  'dumbbells',
                  { key: newId(), min: '', max: '', step: u === 'lb' ? '5' : '2' },
                  `Dumbbells ${d.dumbbells.length + 1} from`,
                )
              }
            />
          </Section>

          <Section footer={`Each weight in ${u}, separated by commas.`}>
            <FieldRow
              label="Kettlebells"
              placeholder="8, 12, 16"
              value={d.kettlebells}
              aria-invalid={badList(d.kettlebells) || undefined}
              onChange={(e) => set({ kettlebells: e.target.value })}
            />
          </Section>

          {d.machines.map((m, i) => {
            const nth = `Machine ${i + 1}`;
            const number = (label: string, key: 'min' | 'max' | 'step', required: boolean) => (
              <FieldRow
                label={label}
                aria-label={`${nth} ${label.toLowerCase()}`}
                suffix={u}
                inputMode="decimal"
                placeholder={key === 'step' ? '5' : undefined}
                value={m[key]}
                aria-invalid={bad(m[key], required) || undefined}
                onChange={(e) => update('machines', m.key, { [key]: e.target.value })}
              />
            );
            const weights = (label: string, key: 'pins' | 'add_ons', placeholder: string) => (
              <FieldRow
                label={label}
                aria-label={`${nth} ${label.toLowerCase()}`}
                placeholder={placeholder}
                value={m[key]}
                aria-invalid={badList(m[key]) || undefined}
                onChange={(e) => update('machines', m.key, { [key]: e.target.value })}
              />
            );
            const ranged = hasRange(m) || !m.pins.trim();
            return (
              <Section key={m.key} header={m.name.trim() || nth}>
                <FieldRow
                  label="Name"
                  aria-label={`${nth} name`}
                  placeholder={nth}
                  value={m.name}
                  onChange={(e) => update('machines', m.key, { name: e.target.value })}
                />
                {number('From', 'min', ranged)}
                {number('To', 'max', ranged)}
                {number('Step', 'step', false)}
                {weights('Pins', 'pins', '9, 18, 27')}
                {weights('Add-ons', 'add_ons', '2.5')}
                {usedFor('machines', m.key, m.exercise_ids, 'Only the exercises listed here')}
                <ListRow
                  title={`Remove ${nth}`}
                  destructive
                  onPress={() => drop('machines', m.key, row('add-machines'))}
                />
              </Section>
            );
          })}
          <Section footer="A stack from, to, by step, or its pins; add-ons add to any pin. A machine is used for the exercises it lists.">
            <ListRow
              title="Add Machine"
              action
              testId="add-machines"
              onPress={() =>
                add(
                  'machines',
                  {
                    key: newId(),
                    name: '',
                    min: '',
                    max: '',
                    step: '',
                    pins: '',
                    add_ons: '',
                    exercise_ids: [],
                  },
                  `Machine ${d.machines.length + 1} name`,
                )
              }
            />
          </Section>

          <Section header="Notes">
            <textarea
              className="text-area"
              aria-label="Notes"
              value={d.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Section>

          {gym && (
            <Section>
              <ListRow title="Delete Gym" destructive onPress={() => void onDelete(gym)} />
            </Section>
          )}
        </div>
      </Editor>
      {picking && (
        <Sheet title="List an Exercise" onClose={() => setPicking(null)}>
          <ExercisePicker
            onPick={(e) => {
              listOn(picking, e.id);
              setPicking(null);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

/** Lines of plain numbers under column names, each with a remove button at its end. */
function Lines({ label, headers, children }: { label: string; headers: string[]; children: ReactNode }) {
  return (
    <div className="set-box">
      <table className="set-table gym-table" aria-label={label}>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
            <td className="remove-cell" />
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
