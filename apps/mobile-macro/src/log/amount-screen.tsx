import {
  AppText,
  confirm,
  HeaderActions,
  type HeaderAction,
  ListRow,
  Loading,
  notify,
  Page,
  Section,
} from '@macrotracker/native-ui';
import { defaultAmount, type Macros, type ServingOption, servingOptions } from '@macrotracker/shared';
import { Redirect, Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { useDiaryEntry, useFood, useRecipe, useTargets } from '../data/hooks';
import { servingOf } from '../data/foods';
import { pickFood, pickNewFood, pickRecipe } from '../data/pick';
import { useActions, useMacroData, useReferenceFoods } from '../data/provider';
import type { DiaryEntry, Food, FoodInput, PickedItem, Recipe, RecipeDetail } from '../data/types';
import { OFF_CREDIT } from '../off/food';
import { useOffNutrients } from '../off/hooks';
import { useNewFood } from '../foods/new-food';
import { OldHealthNote } from '../health/old-health';
import { routes, useAmountOf, useLogParams } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { useEnergy } from '../ui/energy';
import { DataNotice } from '../ui/data-notice';
import { formatDay, formatTime, servingText } from '../ui/format';
import { useToday } from '../ui/today';
import { AmountPage, sameOption, useAmountField } from './amount-page';
import { useLogBasket } from './basket';
import { useEntryTime } from './entry-time';
import { MacroShares, NutritionFacts } from './facts';
import { messageOf, useLogging } from './logging';
import { Closable, LoggingTo } from './notes';
import { type Facts, foodFacts, recipeFacts } from './nutrition';

/** How much of a food or recipe: one to log, one already picked, or an entry in the diary. */
export function AmountScreen() {
  const of = useAmountOf();
  const open = useMacroData() !== null;
  if (!open) {
    return (
      <Closable>
        <DataNotice />
      </Closable>
    );
  }
  if (!of) return <Gone />;
  if ('entry' in of) return <EntryAmount id={of.entry} />;
  if ('picked' in of) return <PickedAmount itemKey={of.picked} />;
  if ('product' in of) return <ProductAmount product={of.product} />;
  if ('recipe' in of) return <RecipeAmount id={of.recipe} amount={of.amount} />;
  return <FoodAmount id={of.food} serving={of.serving} amount={of.amount} />;
}

function Gone({ children = 'This food isn’t on this phone anymore.' }: { children?: string }) {
  return (
    <Closable>
      <Page>
        <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
          {children}
        </AppText>
      </Page>
    </Closable>
  );
}

/** The star, for a food that's on this phone. */
function useStar(food: Food | null | undefined): HeaderAction[] {
  const { toggleFavorite } = useActions();
  if (!food || food.archived) return [];
  return [
    {
      icon: food.is_favorite ? 'starOn' : 'star',
      label: food.is_favorite ? 'Remove From Favorites' : 'Add to Favorites',
      active: food.is_favorite,
      onPress: () =>
        void toggleFavorite(food.id).catch((e: unknown) => notify('Couldn’t Change Favorites', messageOf(e))),
    },
  ];
}

/** What a copy starts with: all but what makes it the USDA's. */
function copyOf({
  id: _id,
  source: _source,
  is_favorite: _star,
  archived: _gone,
  reference: _ref,
  ...food
}: Food) {
  return food;
}

/** A USDA food can't be changed, but a copy can. INDB's license keeps its foods from being copied. */
function CopyFood({ food, onSaved }: { food: Food | null | undefined; onSaved?: (id: string) => void }) {
  const makeFood = useNewFood();
  if (!food?.reference || food.source !== 'usda') return null;
  return (
    <Section>
      <ListRow
        title="Copy to My Foods"
        tone="tint"
        // New Food filled in with it, rather than its own form, because that one says which food was made.
        onPress={() => makeFood({ found: copyOf(food) }, onSaved ?? (() => undefined))}
      />
    </Section>
  );
}

// ── something to log ──

interface Start {
  option: ServingOption;
  amount: number;
}
interface Subject {
  name: string;
  brand?: string | null;
  options: readonly ServingOption[];
  /** Of the food's reference amount (100 g). */
  referenceQty: number;
  baseUnit: string;
  start: Start;
  pick: (option: ServingOption, amount: number) => PickedItem;
  facts: (option: ServingOption, amount: number) => { facts: Facts; partial?: boolean };
  /** From Open Food Facts. */
  credit: boolean;
  /** Set for a food that's on this phone. */
  food?: Food;
  /** A copy of it was made: go on with that. */
  onCopied?: (id: string) => void;
  actions: HeaderAction[];
}

/** A picked item being changed: its key and how it was picked. */
interface Picked {
  key: string;
  start: Start;
}

function foodSubject(
  food: Food | FoodInput,
  asked?: Start,
): Pick<Subject, 'options' | 'start' | 'referenceQty' | 'baseUnit' | 'brand' | 'name' | 'facts'> {
  const all = servingOptions(food.serving_unit, food.servings ?? []);
  const start = asked ?? { option: all[0]!, amount: defaultAmount(all[0]!, food.serving_qty) };
  return {
    name: food.name,
    brand: food.brand,
    baseUnit: food.serving_unit,
    referenceQty: food.serving_qty,
    // A serving that has changed since it was picked keeps the size it had.
    options: all.some((o) => sameOption(o, start.option)) ? all : [start.option, ...all],
    start,
    facts: (o, amount) => ({ facts: foodFacts(food, amount * o.base_amount) }),
  };
}

function FoodAmount({
  id,
  serving,
  amount,
  picked,
}: {
  id: string;
  serving?: string;
  amount?: number;
  picked?: Picked;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState<string | null>(null);
  const food = useFood(copied ?? id);
  const copying = useReferenceFoods() === 'copying';
  const star = useStar(food);
  if (!food) {
    return copying ? (
      <Closable>
        <Loading />
      </Closable>
    ) : (
      <Gone />
    );
  }
  if (food.archived) return <Gone>This food was deleted.</Gone>;
  if (!(food.serving_qty > 0)) return <Gone>This food has no serving size, so it can’t be logged.</Gone>;
  const named = servingOptions(food.serving_unit, food.servings).find((o) => o.label === serving);
  // An amount means nothing without its serving, so if that's gone it starts over.
  const asked = named
    ? { option: named, amount: amount ?? defaultAmount(named, food.serving_qty) }
    : undefined;
  const subject: Subject = {
    ...foodSubject(food, picked?.start ?? asked),
    pick: (o, n) => pickFood(food, o, n),
    credit: food.source === 'off',
    food,
    onCopied: setCopied,
    actions: [
      ...star,
      ...(food.reference
        ? []
        : [
            {
              icon: 'edit',
              label: 'Edit Food',
              onPress: () => router.navigate(routes.editFood(food.id)),
            } as const,
          ]),
    ],
  };
  return <NewAmount subject={subject} picked={picked?.key} />;
}

function ProductAmount({ product, picked }: { product: FoodInput; picked?: Picked }) {
  const nutrients = useOffNutrients(product);
  const food = nutrients ? { ...product, nutrients } : product;
  if (!(food.serving_qty > 0)) return <Gone />;
  const subject: Subject = {
    ...foodSubject(food, picked?.start),
    pick: (o, n) => pickNewFood(food, o, n),
    credit: true,
    actions: [],
  };
  return <NewAmount subject={subject} picked={picked?.key} />;
}

const RECIPE_SERVING: ServingOption = { label: 'serving', base_amount: 1, named: true };

function RecipeAmount({ id, amount = 1, picked }: { id: string; amount?: number; picked?: Picked }) {
  const router = useRouter();
  const recipe = useRecipe(id);
  if (!recipe) return <Gone>This recipe isn’t on this phone anymore.</Gone>;
  if (recipe.archived) return <Gone>This recipe was deleted.</Gone>;
  const subject: Subject = {
    name: recipe.name,
    options: [RECIPE_SERVING],
    referenceQty: 1,
    baseUnit: 'serving',
    start: picked?.start ?? { option: RECIPE_SERVING, amount },
    pick: (_, n) => pickRecipe(recipe, n),
    facts: (_, n) => recipeFacts(recipe, n),
    credit: creditOf(recipe),
    actions: [{ icon: 'edit', label: 'Edit Recipe', onPress: () => router.navigate(routes.editRecipe(id)) }],
  };
  return <NewAmount subject={subject} picked={picked?.key} />;
}

const creditOf = (recipe: RecipeDetail) => recipe.items.some((i) => i.food?.source === 'off');

function PickedAmount({ itemKey }: { itemKey: string }) {
  const log = useLogParams();
  const { items } = useLogBasket();
  // As it was when this opened: it's gone from the basket while the screen closes.
  const [item] = useState(() => items.find((i) => i.key === itemKey));
  if (!item) return <Gone>This food isn’t picked anymore.</Gone>;
  if (item.kind === 'quick') return <Redirect href={routes.quickAdd(log, undefined, itemKey)} />;
  if (item.recipe_id !== null) {
    return (
      <RecipeAmount
        id={item.recipe_id}
        picked={{ key: itemKey, start: { option: RECIPE_SERVING, amount: item.quantity } }}
      />
    );
  }
  if (item.save) {
    const start = servingOf({ ...item.save, servings: item.save.servings ?? [] }, item);
    return <ProductAmount product={item.save} picked={{ key: itemKey, start }} />;
  }
  return <PickedFood id={item.food_id!} item={item} />;
}

function PickedFood({ id, item }: { id: string; item: PickedItem }) {
  const food = useFood(id);
  if (!food) return <Gone />;
  return <FoodAmount id={id} picked={{ key: item.key, start: servingOf(food, item) }} />;
}

/** Long names don't fit in the navigation bar, and they often differ only at the end. */
const LONG_NAME = 24;
const detailOf = (name: string, brand?: string | null) =>
  [name.length > LONG_NAME ? name : null, brand].filter(Boolean).join(' · ') || null;

const describe = (o: ServingOption, baseUnit: string) =>
  o.named && o.label !== baseUnit ? `${o.label} (${servingText(o.base_amount, baseUnit)})` : o.label;

function NewAmount({ subject, picked }: { subject: Subject; picked?: string }) {
  const router = useRouter();
  const log = useLogParams();
  const today = useToday();
  const targets = useTargets(log.date ?? today);
  const energy = useEnergy();
  const basket = useLogBasket();
  const { logAll, addAnother, busy, error } = useLogging(log);
  const [chosen, setChosen] = useState(subject.start.option);
  // A serving edited meanwhile, by its name; one that's gone, the first there is.
  const option =
    subject.options.find((o) => sameOption(o, chosen)) ??
    subject.options.find((o) => o.label === chosen.label) ??
    subject.options[0]!;
  const field = useAmountField(subject.start.amount);
  const [refused, setRefused] = useState<string | null>(null);
  const leave = useUnsavedChanges(
    picked !== undefined && (field.changed || !sameOption(option, subject.start.option)),
  );

  const amount = field.amount.ok ? field.amount.value : null;
  const { facts, partial = false } = subject.facts(option, amount ?? 0);
  const inBase =
    option.base_amount === 1 ? null : servingText((amount ?? 0) * option.base_amount, subject.baseUnit);

  const withItem = (use: (item: PickedItem) => void) => () => {
    if (amount === null) return;
    setRefused(null);
    try {
      use(subject.pick(option, amount));
    } catch (e) {
      setRefused(messageOf(e));
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: subject.name }} />
      <HeaderActions placement="left" actions={[{ icon: 'back', label: 'Back', onPress: router.back }]} />
      {subject.actions.length > 0 ? <HeaderActions actions={subject.actions} /> : null}
      <AmountPage
        field={field}
        unit={option.label}
        summary={
          amount === null
            ? null
            : [`${energy.format(facts.kcal)} ${energy.unit}`, inBase].filter(Boolean).join(' · ')
        }
        note={<LoggingTo log={log} />}
        detail={detailOf(subject.name, subject.brand)}
        units={{
          options: subject.options,
          selected: option,
          describe: (o) => describe(o, subject.baseUnit),
          onSelect: (o) => {
            if (sameOption(o, option)) return;
            setChosen(o);
            field.restart(defaultAmount(o, subject.referenceQty));
          },
        }}
        busy={busy}
        error={refused ?? error}
        buttons={
          picked === undefined
            ? [
                { title: 'Add Another', kind: 'tinted', onPress: withItem(addAnother) },
                { title: 'Log Food', onPress: withItem((item) => void logAll([item])) },
              ]
            : [
                {
                  title: 'Update',
                  onPress: withItem((item) => {
                    basket.replace(picked, item);
                    leave(router.back);
                  }),
                },
              ]
        }
      >
        <MacroShares macros={facts} targets={targets} />
        <NutritionFacts
          facts={facts}
          notes={[
            ...(partial ? ['Some ingredients don’t list every nutrient, so those totals may be low.'] : []),
            ...(subject.credit ? [OFF_CREDIT] : []),
          ]}
        />
        <CopyFood food={subject.food} onSaved={subject.onCopied} />
      </AmountPage>
    </>
  );
}

// ── an entry in the diary ──

function EntryAmount({ id }: { id: string }) {
  const entry = useDiaryEntry(id);
  // Kept while the screen closes after deleting it.
  const [opened] = useState(entry);
  const shown = entry ?? opened;
  if (!shown) return <Gone>This entry was deleted.</Gone>;
  if (shown.kind === 'quick') return <Redirect href={routes.quickAdd({}, id)} />;
  return <EntryForm entry={shown} />;
}

/** The entry's own numbers at another amount, as `updateEntry` will save them. */
function entryFacts(
  entry: DiaryEntry,
  amount: number,
  food: Food | null | undefined,
  recipe: Recipe | RecipeDetail | null | undefined,
): { facts: Facts; partial: boolean } {
  const before = entry.amount ?? 0;
  const scalable = before > 0 && entry.quantity > 0;
  const f = scalable ? amount / before : 0;
  const size = food?.servings.find((s) => s.label === entry.unit)?.base_amount ?? 1;
  const quantity = scalable ? entry.quantity * f : amount * size;
  const known =
    food && food.serving_qty > 0
      ? { facts: foodFacts(food, quantity), partial: false }
      : recipe && 'items' in recipe
        ? recipeFacts(recipe, quantity)
        : { facts: { kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0, nutrients: {} }, partial: false };
  if (!scalable) return known;
  const own: Macros = {
    kcal: entry.kcal * f,
    protein_g: entry.protein_g * f,
    carb_g: entry.carb_g * f,
    fat_g: entry.fat_g * f,
  };
  return { ...known, facts: { ...known.facts, ...own } };
}

function EntryForm({ entry }: { entry: DiaryEntry }) {
  const router = useRouter();
  const energy = useEnergy();
  const targets = useTargets(entry.date);
  const { updateEntry, deleteEntry } = useActions();
  const food = useFood(entry.food_id ?? '');
  const recipe = useRecipe(entry.recipe_id ?? '');
  const star = useStar(food);
  const { time, picked, pick, picker } = useEntryTime(entry);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useAmountField(entry.amount ?? 0);
  // Another device may change the entry while it's open: what nobody typed over follows.
  field.follow(entry.amount ?? 0);
  const leave = useUnsavedChanges(!busy && (field.changed || picked !== undefined));

  const amount = field.amount.ok ? field.amount.value : null;
  // One logged as 0 can still have its time changed.
  const shown = field.changed ? amount : (entry.amount ?? 0);
  const { facts, partial } = entryFacts(entry, shown ?? 0, food, recipe);

  const run = async (act: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await act();
      leave(router.back);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const save = () => {
    if (busy) return;
    if (!field.changed && picked === undefined) return router.back();
    void run(async () => {
      const kept = await updateEntry(entry.id, {
        ...(picked === undefined ? {} : { time: picked }),
        ...(field.changed && amount !== null ? { amount } : {}),
      });
      if (!kept) throw new Error('This entry was deleted on another device.');
    });
  };
  const remove = async () => {
    const ok = await confirm({
      title: 'Delete From Diary?',
      message: `${entry.name}, ${formatTime(entry.time)}`,
      action: 'Delete',
      destructive: true,
    });
    if (ok) await run(() => deleteEntry(entry.id));
  };
  const edit: HeaderAction[] =
    food && !food.reference && !food.archived
      ? [{ icon: 'edit', label: 'Edit Food', onPress: () => router.navigate(routes.editFood(food.id)) }]
      : recipe && !recipe.archived
        ? [
            {
              icon: 'edit',
              label: 'Edit Recipe',
              onPress: () => router.navigate(routes.editRecipe(recipe.id)),
            },
          ]
        : [];
  return (
    <>
      <Stack.Screen options={{ title: entry.name }} />
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: router.back }]} />
      {star.length + edit.length > 0 ? <HeaderActions actions={[...star, ...edit]} /> : null}
      <AmountPage
        field={field.changed ? field : { ...field, amount: { ok: true, value: entry.amount ?? 0 } }}
        unit={entry.unit ?? ''}
        summary={shown === null ? null : `${energy.format(facts.kcal)} ${energy.unit}`}
        detail={detailOf(entry.name, food?.brand)}
        busy={busy}
        error={error}
        buttons={[{ title: 'Save', onPress: save }]}
      >
        <Section
          footer={
            entry.missing ? 'This food isn’t on this phone, so only what was logged is shown.' : undefined
          }
        >
          <ListRow title="Time" value={formatTime(time)} onPress={pick} />
          <ListRow title="Day" value={formatDay(entry.date)} />
        </Section>
        {field.changed || picked !== undefined ? <OldHealthNote entryId={entry.id} /> : null}
        <MacroShares macros={facts} targets={targets} />
        <NutritionFacts
          facts={facts}
          notes={[
            ...(partial ? ['Some ingredients don’t list every nutrient, so those totals may be low.'] : []),
            ...(food?.source === 'off' || (recipe && creditOf(recipe)) ? [OFF_CREDIT] : []),
          ]}
        />
        <CopyFood food={food} />
        <Section>
          <ListRow
            title="Delete From Diary"
            tone="destructive"
            disabled={busy}
            onPress={() => void remove()}
          />
        </Section>
      </AmountPage>
      {picker}
    </>
  );
}
