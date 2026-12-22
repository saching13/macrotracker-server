import { mealForTime, MEAL_DEFAULT_TIMES, type Meal } from '@macrotracker/shared/diary';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { today, trim } from '../../format';
import {
  AppButton,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  PickerRow,
  SearchField,
  Section,
  Segmented,
  Sheet,
} from '../../ui';
import { energyText, parseNumber, useEnergyUnit, useInvalidateDiary } from './shared';

type Entry = Schemas['Entry'];
type Food = Schemas['Food'];
type Recipe = Schemas['Recipe'];

export const MEAL_NAMES: Record<Meal, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snack: 'Snacks',
  dinner: 'Dinner',
};

const mealLabel = (time: string) => (/^\d\d:\d\d$/.test(time) ? MEAL_NAMES[mealForTime(time)] : '');

/** Time to file a new entry under: now on today, else lunch's usual time. */
function defaultTime(date: string): string {
  if (date !== today()) return MEAL_DEFAULT_TIMES.lunch;
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const MODES = [
  { value: 'search', label: 'Search' },
  { value: 'recipes', label: 'Recipes' },
  { value: 'quick', label: 'Quick Add' },
] as const;

/** Log a food, a recipe or plain macros on a day. Picking one opens its amount in the same sheet. */
export function LogFoodSheet({ date, onClose }: { date: string; onClose: () => void }) {
  const [mode, setMode] = useState<(typeof MODES)[number]['value']>('search');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<{ food: Food } | { recipe: Recipe } | null>(null);
  const title = !picked ? 'Log Food' : 'food' in picked ? picked.food.name : picked.recipe.name;
  return (
    <Sheet title={title} onClose={onClose} onBack={picked ? () => setPicked(null) : undefined}>
      {!picked ? (
        <>
          <Segmented label="How to log" value={mode} options={MODES} onChange={setMode} />
          {mode === 'search' && <FoodSearch q={q} setQ={setQ} onPick={(food) => setPicked({ food })} />}
          {mode === 'recipes' && <RecipeList onPick={(recipe) => setPicked({ recipe })} />}
          {mode === 'quick' && <QuickAdd date={date} onDone={onClose} />}
        </>
      ) : 'food' in picked ? (
        <FoodAmount food={picked.food} date={date} onDone={onClose} />
      ) : (
        <RecipeAmount recipe={picked.recipe} date={date} onDone={onClose} />
      )}
    </Sheet>
  );
}

function FoodSearch({
  q,
  setQ,
  onPick,
}: {
  q: string;
  setQ: (q: string) => void;
  onPick: (f: Food) => void;
}) {
  const energy = useEnergyUnit();
  const text = q.trim();
  const searching = text.length >= 2;
  const search = useQuery({
    queryKey: ['foods', text],
    enabled: searching,
    queryFn: () => unwrap(api.GET('/macro/v1/foods/search', { params: { query: { q: text, limit: 25 } } })),
  });
  const recent = useQuery({
    queryKey: ['recent'],
    queryFn: () => unwrap(api.GET('/macro/v1/foods/recent', { params: { query: { limit: 15 } } })),
  });
  const shown = searching ? search : recent;
  const foods = shown.data?.foods;
  return (
    <>
      <SearchField label="Search foods" placeholder="Search Foods" value={q} onChange={setQ} autoFocus />
      <ErrorText error={shown.error} />
      {!foods && !shown.error && <Loading label={searching ? 'Searching' : 'Loading recent foods'} />}
      {foods && (
        <Section header={searching ? 'Results' : 'Recent'}>
          {foods.map((f) => (
            <ListRow
              key={f.id}
              testId="food-result"
              title={f.name}
              detail={`${f.brand ? `${f.brand} · ` : ''}${energyText(f.kcal_per_serving, energy)} / ${trim(
                f.serving_qty,
              )} ${f.serving_unit}${f.reference ? ' · USDA' : ''}`}
              onPress={() => onPick(f)}
            />
          ))}
          {foods.length === 0 && (
            <ListRow title={searching ? 'No foods found' : 'Foods you log show up here'} />
          )}
        </Section>
      )}
    </>
  );
}

function RecipeList({ onPick }: { onPick: (r: Recipe) => void }) {
  const energy = useEnergyUnit();
  const recipes = useQuery({
    queryKey: ['recipes'],
    queryFn: () => unwrap(api.GET('/macro/v1/recipes')),
  });
  if (!recipes.data) return recipes.error ? <ErrorText error={recipes.error} /> : <Loading />;
  return (
    <>
      <ErrorText error={recipes.error} />
      <Section>
        {recipes.data.recipes.map((r) => (
          <ListRow
            key={r.id}
            testId="recipe-result"
            title={r.name}
            detail={`${energyText(r.total_kcal / (r.servings > 0 ? r.servings : 1), energy)} per serving`}
            onPress={() => onPick(r)}
          />
        ))}
        {recipes.data.recipes.length === 0 && (
          <ListRow title="No recipes yet" detail="Build them in the app, or add one from the library." />
        )}
      </Section>
    </>
  );
}

/** The end of every logging form: what it comes to, any error, and Log. */
function LogForm({
  ok,
  busy,
  error,
  summary,
  onLog,
  children,
}: {
  ok: boolean;
  busy: boolean;
  error: Error | null;
  summary?: string;
  onLog: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="page-body"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (ok && !busy) onLog();
      }}
    >
      <Section footer={summary}>{children}</Section>
      <ErrorText error={error} />
      <AppButton kind="filled" type="submit" wide disabled={!ok || busy}>
        {busy ? 'Logging…' : 'Log'}
      </AppButton>
    </form>
  );
}

/** A food by amount, a recipe by servings, or plain macros. */
type NewEntry = { date: string; time: string } & (
  | { food_id: string; quantity: number; serving_label: string; serving_amount: number }
  | { recipe_id: string; quantity: number }
  | { kcal: number; protein_g: number; carb_g: number; fat_g: number }
);

function useLog(onDone: () => void) {
  const invalidate = useInvalidateDiary();
  const log = useMutation({
    mutationFn: (body: NewEntry) => unwrap(api.POST('/macro/v1/entries', { body })),
    onSuccess: invalidate,
  });
  // Given here, onDone is skipped when this form is gone: a slow log doesn't
  // close the sheet someone has moved on in.
  return { ...log, send: (body: NewEntry) => log.mutate(body, { onSuccess: onDone }) };
}

function TimeRow({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  return (
    <FieldRow label="Time" type="time" required value={value} onChange={(e) => onChange(e.target.value)} />
  );
}

function FoodAmount({ food, date, onDone }: { food: Food; date: string; onDone: () => void }) {
  const energy = useEnergyUnit();
  const units = [
    { label: food.serving_unit, base: 1 },
    ...food.servings.map((s) => ({ label: s.label, base: s.base_amount })),
  ];
  const [unit, setUnit] = useState(units.length > 1 ? 1 : 0);
  const [amount, setAmount] = useState(units.length > 1 ? '1' : String(food.serving_qty));
  const [time, setTime] = useState(defaultTime(date));
  const n = parseNumber(amount);
  const quantity = n * units[unit]!.base;
  const ok = Number.isFinite(quantity) && quantity > 0;
  const log = useLog(onDone);
  return (
    <LogForm
      ok={ok}
      busy={log.isPending}
      error={log.error}
      summary={`${energyText(ok ? (food.kcal_per_serving * quantity) / food.serving_qty : 0, energy)} · ${mealLabel(time)}`}
      onLog={() =>
        log.send({
          date,
          time,
          food_id: food.id,
          quantity,
          serving_label: units[unit]!.label,
          serving_amount: n,
        })
      }
    >
      <FieldRow
        label="Amount"
        inputMode="decimal"
        autoFocus
        onFocus={(e) => e.target.select()}
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <PickerRow
        title="Unit"
        value={String(unit)}
        options={units.map((u, i) => ({
          value: String(i),
          label: i > 0 ? `${u.label} (${trim(u.base)} ${food.serving_unit})` : u.label,
        }))}
        onChange={(v) => setUnit(Number(v))}
      />
      <TimeRow value={time} onChange={setTime} />
    </LogForm>
  );
}

function RecipeAmount({ recipe, date, onDone }: { recipe: Recipe; date: string; onDone: () => void }) {
  const energy = useEnergyUnit();
  const [servings, setServings] = useState('1');
  const [time, setTime] = useState(defaultTime(date));
  const n = parseNumber(servings);
  const ok = Number.isFinite(n) && n > 0;
  const log = useLog(onDone);
  const kcal = ok ? (recipe.total_kcal * n) / (recipe.servings > 0 ? recipe.servings : 1) : 0;
  return (
    <LogForm
      ok={ok}
      busy={log.isPending}
      error={log.error}
      summary={`${energyText(kcal, energy)} · ${mealLabel(time)}`}
      onLog={() => log.send({ date, time, recipe_id: recipe.id, quantity: n })}
    >
      <FieldRow
        label="Servings"
        inputMode="decimal"
        autoFocus
        onFocus={(e) => e.target.select()}
        value={servings}
        onChange={(e) => setServings(e.target.value)}
      />
      <TimeRow value={time} onChange={setTime} />
    </LogForm>
  );
}

function QuickAdd({ date, onDone }: { date: string; onDone: () => void }) {
  const energy = useEnergyUnit();
  const [v, setV] = useState({ kcal: '', protein_g: '', carb_g: '', fat_g: '' });
  const [time, setTime] = useState(defaultTime(date));
  // Macros may be left empty; calories may not.
  const num = (s: string) => (s.trim() === '' ? 0 : parseNumber(s));
  const ok = v.kcal.trim() !== '' && Object.values(v).every((x) => Number.isFinite(num(x)) && num(x) >= 0);
  const log = useLog(onDone);
  const field = (key: keyof typeof v, name: string, unit: string) => (
    <FieldRow
      label={name}
      aria-label={`${name} (${unit})`}
      suffix={unit}
      placeholder="0"
      inputMode="decimal"
      autoFocus={key === 'kcal'}
      value={v[key]}
      onChange={(e) => setV({ ...v, [key]: e.target.value })}
    />
  );
  return (
    <LogForm
      ok={ok}
      busy={log.isPending}
      error={log.error}
      summary={`${ok ? `${energyText(num(v.kcal), energy)} · ` : ''}${mealLabel(time)}`}
      onLog={() =>
        log.send({
          date,
          time,
          kcal: num(v.kcal),
          protein_g: num(v.protein_g),
          carb_g: num(v.carb_g),
          fat_g: num(v.fat_g),
        })
      }
    >
      {field('kcal', 'Calories', 'kcal')}
      {field('protein_g', 'Protein', 'g')}
      {field('carb_g', 'Carbs', 'g')}
      {field('fat_g', 'Fat', 'g')}
      <TimeRow value={time} onChange={setTime} />
    </LogForm>
  );
}

/** Change or delete a logged entry. */
export function EditEntrySheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const energy = useEnergyUnit();
  const invalidate = useInvalidateDiary();
  const quick = !entry.food_id && !entry.recipe_id;
  const inServings = entry.serving_amount != null && entry.serving_label != null;
  const before = quick ? entry.kcal : inServings ? entry.serving_amount! : entry.quantity;
  const [text, setText] = useState(trim(before));
  const [time, setTime] = useState(entry.time ?? MEAL_DEFAULT_TIMES[entry.meal as Meal] ?? '12:00');
  const n = parseNumber(text);
  const ok = Number.isFinite(n) && (quick ? n >= 0 : n > 0);
  const save = useMutation({
    mutationFn: () => {
      const body: { time?: string; kcal?: number; quantity?: number; serving_amount?: number } = {};
      if (time !== entry.time) body.time = time;
      // The field shows two decimals: untouched, the stored amount stays exact.
      if (text !== trim(before)) body[quick ? 'kcal' : inServings ? 'serving_amount' : 'quantity'] = n;
      return unwrap(api.PATCH('/macro/v1/entries/{id}', { params: { path: { id: entry.id } }, body }));
    },
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => unwrap(api.DELETE('/macro/v1/entries/{id}', { params: { path: { id: entry.id } } })),
    onSuccess: invalidate,
  });
  const busy = save.isPending || remove.isPending;
  return (
    <Sheet title={entry.name} onClose={onClose}>
      <p className="note">
        {energyText(entry.kcal, energy)} · {Math.round(entry.protein_g)} g protein ·{' '}
        {Math.round(entry.carb_g)} g carbs · {Math.round(entry.fat_g)} g fat
      </p>
      <form
        className="page-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok || busy) return;
          remove.reset();
          save.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <Section>
          <FieldRow
            label={quick ? 'Calories' : 'Amount'}
            aria-label={quick ? 'Calories (kcal)' : undefined}
            suffix={quick ? 'kcal' : inServings ? entry.serving_label! : 'g'}
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <TimeRow value={time} onChange={setTime} />
        </Section>
        <ErrorText error={save.error ?? remove.error} />
        <AppButton kind="filled" type="submit" wide disabled={!ok || busy}>
          {save.isPending ? 'Saving…' : 'Save'}
        </AppButton>
        <AppButton
          kind="destructive"
          wide
          disabled={busy}
          onClick={() => {
            save.reset();
            remove.mutate(undefined, { onSuccess: onClose });
          }}
        >
          Delete
        </AppButton>
      </form>
    </Sheet>
  );
}
