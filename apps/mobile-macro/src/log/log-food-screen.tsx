import {
  AppText,
  GroupedList,
  type GroupedSection,
  HeaderActions,
  ListRow,
  notify,
  SearchField,
  Section,
  Segmented,
} from '@macrotracker/native-ui';
import {
  defaultAmount,
  rankFoods,
  searchTerms,
  type ServingOption,
  servingOptions,
} from '@macrotracker/shared';
import { useNavigation, useRouter } from 'expo-router';
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  useFavorites,
  useFoods,
  useFoodSearch,
  useLastServings,
  useOwnBarcodes,
  useRecentFoods,
  useRecipes,
} from '../data/hooks';
import { pickFood, pickNewFood, pickRecipe } from '../data/pick';
import { useMacroData, useReferenceFoods } from '../data/provider';
import type { Food, FoodInput, PickedItem, Recipe } from '../data/types';
import { useNewFood } from '../foods/new-food';
import { routes, useLogParams } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { OFF_CREDIT, offFailureText } from '../off/food';
import { useOffSearch } from '../off/hooks';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { FoodRow } from '../ui/food-row';
import { formatTime, servingWithSize } from '../ui/format';
import { localDate } from '../time';
import { useAnnounce } from '../ui/announce';
import { useLogBasket } from './basket';
import { BasketBar } from './basket-bar';
import { LoggingTo } from './notes';
import { messageOf, useLogging, useLogTime } from './logging';
import { TimePicker } from './time-picker';

type SearchBar = NonNullable<NonNullable<ComponentProps<typeof SearchField>['ref']>['current']>;

/** Everything there is to log, over the whole screen: pick one or several, then log them at one time. */
export function LogFoodScreen() {
  const open = useMacroData() !== null;
  const router = useRouter();
  const navigation = useNavigation();
  const log = useLogParams();
  const time = useLogTime(log);
  const basket = useLogBasket();
  const logging = useLogging(log);
  const [query, setQuery] = useState('');
  /** The day the wheels were opened on. */
  const [picking, setPicking] = useState<string | null>(null);

  // Asks however it's closed; one way out for every button, swipe and Android's Back.
  useUnsavedChanges(basket.items.length > 0 && !logging.busy, {
    title: 'Discard Picked Foods?',
    message: 'The foods you picked haven’t been logged.',
    action: 'Discard Foods',
  });
  const { clear } = basket;
  useEffect(() => clear, [clear]);

  // iOS focuses the field only once the screen has finished opening, and it should only then, not on coming back.
  const field = useRef<SearchBar>(null);
  const focused = useRef(false);
  useEffect(
    () =>
      navigation.addListener(
        'transitionEnd' as never,
        ((e: { data?: { closing?: boolean } }) => {
          if (e.data?.closing || focused.current) return;
          focused.current = true;
          field.current?.focus();
        }) as never,
      ),
    [navigation],
  );

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={styles.fill}>
      <HeaderActions
        placement="left"
        // A word, not an X: iOS shows its own X beside the field, to end the search.
        actions={[{ label: 'Cancel', disabled: logging.busy, onPress: close }]}
      />
      <HeaderActions
        actions={[
          { icon: 'barcode', label: 'Scan Barcode', onPress: () => router.navigate(routes.barcode(log)) },
          {
            label: `Time, ${formatTime(time)}`,
            text: formatTime(time),
            onPress: () => setPicking(localDate(new Date())),
          },
        ]}
      />
      <SearchField ref={field} keepBar placeholder="Foods, Brands and Recipes" onChange={setQuery} />
      {open ? (
        <>
          <View style={styles.fill}>
            <Choices query={query} />
          </View>
          <BasketBar log={log} logging={logging} />
        </>
      ) : (
        <DataNotice />
      )}
      {picking !== null ? (
        <TimePicker
          time={time}
          // On the day it was chosen, however late it's logged.
          onChange={(t) => router.setParams({ date: log.date ?? picking, time: t })}
          onNow={
            log.time !== undefined && (log.date === undefined || log.date === localDate(new Date()))
              ? () => router.setParams({ date: undefined, time: undefined })
              : undefined
          }
          onClose={() => setPicking(null)}
        />
      ) : null}
    </View>
  );
}

/** A row of the list: something to log, or anything else. */
interface Row {
  key: string;
  row: ReactNode;
}
type Kind = 'recent' | 'favorites' | 'recipes' | 'foods';
const KINDS: readonly { value: Kind; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'favorites', label: 'Favorites' },
  { value: 'recipes', label: 'Recipes' },
  { value: 'foods', label: 'My Foods' },
];
const RECENT_ROWS = 20;

interface Usual {
  option: ServingOption;
  amount: number;
}
/** Without a last time to go by: one of its first serving. */
function usualOf(food: Food | FoodInput): Usual {
  const option = servingOptions(food.serving_unit, food.servings ?? [])[0]!;
  return { option, amount: defaultAmount(option, food.serving_qty) };
}

/** One row for each thing that can be logged, with what its + adds. */
function useRows() {
  const router = useRouter();
  const log = useLogParams();
  const energy = useEnergy();
  const { add } = useLogBasket();
  // What a food was logged with last time is its usual amount, in every list.
  const recent = useRecentFoods(200);
  const servings = useLastServings();
  const usual = useMemo(() => {
    const all = new Map<string, Usual>();
    for (const r of recent ?? []) if (!all.has(r.food.id)) all.set(r.food.id, r);
    return all;
  }, [recent]);

  const pick = (make: () => PickedItem) => () => {
    try {
      const item = make();
      add(item);
      AccessibilityInfo.announceForAccessibility(`${item.name} added`);
    } catch (e) {
      notify('Couldn’t Add This Food', messageOf(e));
    }
  };
  const kcal = (v: number) => (Number.isFinite(v) ? energy.format(v) : undefined);
  const row = (
    title: string,
    brand: string | null | undefined,
    { option, amount }: Usual,
    baseUnit: string,
    each: number,
    onPress: () => void,
    make: () => PickedItem,
  ) => (
    <FoodRow
      title={title}
      subtitle={[brand, servingWithSize(amount, option, baseUnit)].filter(Boolean).join(' · ')}
      value={kcal(each * amount * option.base_amount)}
      unit={energy.unit}
      onPress={onPress}
      onAdd={pick(make)}
    />
  );

  const food = (f: Food, as: Usual = usual.get(f.id) ?? usualOf(f), key = f.id): Row => ({
    key,
    row: row(
      f.name,
      f.brand,
      as,
      f.serving_unit,
      f.kcal_per_serving / f.serving_qty,
      () => {
        // A serving the food no longer has can't be named: the same amount in its base unit.
        const options = servingOptions(f.serving_unit, f.servings);
        const base = options.find((o) => !o.named && o.base_amount === 1)!;
        const named = options.some(
          (o) => o.label === as.option.label && o.base_amount === as.option.base_amount,
        );
        router.navigate(
          routes.amount(
            named
              ? { food: f.id, serving: as.option.label, amount: as.amount }
              : { food: f.id, serving: base.label, amount: as.amount * as.option.base_amount },
            log,
          ),
        );
      },
      () => pickFood(f, as.option, as.amount),
    ),
  });
  const product = (p: FoodInput): Row => {
    const as = usualOf(p);
    return {
      key: `off-${p.barcode ?? p.name}`,
      row: row(
        p.name,
        p.brand,
        as,
        p.serving_unit,
        p.kcal_per_serving / p.serving_qty,
        () => router.navigate(routes.amount({ product: p }, log)),
        () => pickNewFood(p, as.option, as.amount),
      ),
    };
  };
  const recipe = (r: Recipe): Row => {
    const amount = servings?.get(r.id) ?? 1;
    return {
      key: `recipe-${r.id}`,
      row: row(
        r.name,
        null,
        { option: { label: 'serving', base_amount: 1, named: true }, amount },
        'serving',
        r.total_kcal / (r.servings > 0 ? r.servings : 1),
        () => router.navigate(routes.amount({ recipe: r.id, amount }, log)),
        () => pickRecipe(r, amount),
      ),
    };
  };
  return { recent, food, product, recipe };
}

const note = (key: string, text: string): Row => ({
  key,
  row: (
    <AppText color="secondaryLabel" style={styles.note}>
      {text}
    </AppText>
  ),
});

const COPYING = 'The USDA foods are still being copied in. This happens once.';
const NO_BUILT_IN = 'The USDA foods couldn’t be copied in. Close the app and open it again.';

function Choices({ query }: { query: string }) {
  return query.trim() === '' ? <Lists /> : <Results query={query} />;
}

function List({ sections, header }: { sections: GroupedSection<Row>[]; header?: ReactNode }) {
  return (
    <GroupedList
      sections={sections}
      keyOf={(r) => r.key}
      renderRow={(r) => r.row}
      header={header}
      empty={null}
    />
  );
}

/** New Food, and then the food it made to log. */
function useMakeFood(): (name?: string) => void {
  const router = useRouter();
  const log = useLogParams();
  const makeFood = useNewFood();
  return (name) =>
    makeFood(name === undefined ? {} : { name }, (food) => router.navigate(routes.amount({ food }, log)));
}

function Lists() {
  const router = useRouter();
  const makeFood = useMakeFood();
  const log = useLogParams();
  const [kind, setKind] = useState<Kind>('recent');
  const rows = useRows();
  const favorites = useFavorites();
  const recipes = useRecipes();
  const foods = useFoods();

  const listed: Record<Kind, () => Row[]> = {
    recent: () => (rows.recent ?? []).slice(0, RECENT_ROWS).map((r) => rows.food(r.food, r, r.key)),
    favorites: () => (favorites ?? []).map((f) => rows.food(f)),
    recipes: () => (recipes ?? []).map(rows.recipe),
    foods: () => (foods ?? []).map((f) => rows.food(f)),
  };
  const none: Record<Kind, string> = {
    recent: 'Foods you log show here.',
    favorites: 'Foods you star show here.',
    recipes: 'You have no recipes yet.',
    foods: 'Foods you make or scan show here.',
  };
  const list = listed[kind]();
  const data = [
    ...(list.length > 0 ? list : [note('none', none[kind])]),
    ...(kind === 'recipes'
      ? [
          {
            key: 'library',
            row: <ListRow title="Shared Library" onPress={() => router.navigate('/library')} />,
          },
        ]
      : []),
  ];
  return (
    <List
      sections={[{ key: kind, title: KINDS.find((k) => k.value === kind)!.label, data }]}
      header={
        <View style={styles.header}>
          <LoggingTo log={log} />
          <Section>
            <ListRow
              title="Quick Add"
              subtitle="Calories or macros only"
              onPress={() => router.navigate(routes.quickAdd(log))}
            />
            <ListRow title="New Food" onPress={() => makeFood()} />
            <ListRow title="New Recipe" onPress={() => router.navigate(routes.newRecipe())} />
          </Section>
          <Segmented name="Show" options={KINDS} value={kind} onChange={setKind} />
        </View>
      }
    />
  );
}

function Results({ query }: { query: string }) {
  const log = useLogParams();
  const makeFood = useMakeFood();
  const rows = useRows();
  const found = useFoodSearch(query);
  const builtIn = useReferenceFoods();
  const recipes = useRecipes();
  const own = useOwnBarcodes();
  const { search, retry } = useOffSearch(query);
  useAnnounce(search.state === 'failed' ? offFailureText(search.why) : null);

  const mine = useMemo(() => {
    const as = (q: string) => rankFoods(recipes ?? [], searchTerms(q));
    const typed = as(query);
    return typed.length > 0 || !found?.corrected ? typed : as(found.corrected);
  }, [recipes, query, found?.corrected]);
  const foods = found?.foods ?? [];

  const online: Row[] = [];
  if (search.state === 'searching') {
    online.push({
      key: 'searching',
      row: (
        <View style={styles.searching}>
          <ActivityIndicator />
          <AppText color="secondaryLabel">Searching…</AppText>
        </View>
      ),
    });
  } else if (search.state === 'failed') {
    online.push(note('failed', offFailureText(search.why)), {
      key: 'retry',
      row: <ListRow title="Try Again" tone="tint" onPress={retry} />,
    });
  } else if (search.state === 'done') {
    // One that's an own food already isn't offered again, even if it has another name there.
    const more = search.foods.filter((p) => !p.barcode || !own?.has(p.barcode));
    online.push(
      ...(more.length > 0 ? more.map(rows.product) : [note('no-products', 'No other products found.')]),
    );
    online.push({
      key: 'credit',
      row: (
        <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
          {OFF_CREDIT}
        </AppText>
      ),
    });
  }

  const phone = foods.map((f) => rows.food(f));
  if (phone.length === 0) phone.push(note('no-foods', 'No foods match.'));
  if (builtIn !== 'ready') phone.push(note('built-in', builtIn === 'copying' ? COPYING : NO_BUILT_IN));
  const name = query.trim();
  const sections: GroupedSection<Row>[] = [
    ...(mine.length > 0 ? [{ key: 'recipes', title: 'Recipes', data: mine.map(rows.recipe) }] : []),
    { key: 'phone', title: 'On This Phone', data: phone },
    ...(online.length > 0 ? [{ key: 'online', title: 'Open Food Facts', data: online }] : []),
    {
      key: 'new',
      title: 'Not Here?',
      data: [
        {
          key: 'new-food',
          row: <ListRow title={`New Food “${name}”`} onPress={() => makeFood(name)} />,
        },
      ],
    },
  ];
  return (
    <List
      sections={sections}
      header={
        <View style={styles.above}>
          <LoggingTo log={log} />
          {found?.corrected ? (
            <AppText variant="subheadline" color="secondaryLabel" style={styles.day}>
              {`No foods match “${name}”. Showing “${found.corrected}”.`}
            </AppText>
          ) : null}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { gap: 24 },
  above: { gap: 8 },
  day: { paddingHorizontal: 16 },
  note: { paddingHorizontal: 16, paddingVertical: 14 },
  searching: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16 },
});
