import { AppText, GroupedList, HeaderActions, ListRow, SearchField, Section } from '@macrotracker/native-ui';
import { type ServingOption, defaultAmount, servingOptions } from '@macrotracker/shared';
import { useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFoodSearch, useFoods, useRecentFoods } from '../data/hooks';
import { useReferenceFoods } from '../data/provider';
import type { Food, FoodInput } from '../data/types';
import { note, type Row, useOnlineRows } from '../off/online-rows';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { dropIngredientRequest, ingredientRequest } from './ingredient';
import { useNewFood } from './new-food';
import { shown } from './numbers';

/** For a recent food: how much of it last time. */
interface Last {
  option: ServingOption;
  amount: number;
}

/** An ingredient's food, the first screen of its sheet: one on this phone, or a product from Open Food Facts. */
export function PickIngredientScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const [request] = useState(ingredientRequest);
  const [query, setQuery] = useState('');
  const q = query.trim();
  const found = useFoodSearch(q);
  const recent = useRecentFoods();
  const mine = useFoods();
  const reference = useReferenceFoods();
  const newFood = useNewFood();
  const energy = useEnergy();
  const online = useOnlineRows(q, productRow);

  const close = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else router.replace('/');
  }, [navigation, router]);
  useEffect(() => {
    if (!request) close();
  }, [request, close]);
  useEffect(() => () => dropIngredientRequest(request), [request]);

  const open = (food: string, last?: Last) =>
    // Not `push`: a double tap would open two.
    router.navigate({
      pathname: '/recipes/ingredient-amount',
      params: { food, ...(last ? { serving: last.option.label, amount: String(last.amount) } : {}) },
    });

  function foodRow(key: string, food: Food | FoodInput, last: Last | undefined, onPress: () => void): Row {
    const option = last?.option ?? servingOptions(food.serving_unit, food.servings ?? [])[0]!;
    const amount = last?.amount ?? defaultAmount(option, food.serving_qty);
    const kcal =
      food.serving_qty > 0
        ? `${energy.format((food.kcal_per_serving * amount * option.base_amount) / food.serving_qty)} ${energy.unit}`
        : undefined;
    return {
      key,
      row: (
        <ListRow
          title={food.name}
          subtitle={[food.brand, `${shown(amount)} ${option.label}`].filter(Boolean).join(' · ')}
          value={kcal}
          onPress={onPress}
        />
      ),
    };
  }
  function productRow(p: FoodInput): Row {
    return foodRow(`off/${p.barcode ?? p.name}`, p, undefined, () =>
      router.navigate({
        pathname: '/recipes/ingredient-amount',
        params: { product: JSON.stringify(p) },
      }),
    );
  }

  if (!found || !recent || !mine) {
    return (
      <>
        <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: close }]} />
        <DataNotice />
      </>
    );
  }
  const choices = (foods: readonly Food[]): Row[] =>
    foods.map((food) => foodRow(food.id, food, undefined, () => open(food.id)));
  const sections = (
    q
      ? [
          {
            key: 'found',
            title: 'On This Phone',
            data: found.foods.length > 0 ? choices(found.foods) : [note('no-foods', 'No foods match.')],
          },
          { key: 'online', title: 'Open Food Facts', data: online },
        ]
      : [
          {
            key: 'recent',
            title: 'Recent',
            data: recent.map((r) => foodRow(`recent/${r.key}`, r.food, r, () => open(r.food.id, r))),
          },
          { key: 'mine', title: 'My Foods', data: choices(mine) },
        ]
  ).filter((s) => s.data.length > 0);

  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: close }]} />
      <SearchField placeholder="Search Foods" onChange={setQuery} />
      <GroupedList<Row>
        sections={sections}
        keyOf={(c) => c.key}
        header={
          <View style={styles.header}>
            <Section>
              <ListRow
                title="New Food"
                tone="tint"
                onPress={() => newFood(q ? { name: q } : {}, (id) => open(id))}
              />
            </Section>
            {q && found.corrected ? (
              <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
                {`No foods match “${q}”. Showing “${found.corrected}”.`}
              </AppText>
            ) : null}
            {reference === 'ready' ? null : (
              <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
                {reference === 'copying'
                  ? 'The USDA foods are still being copied to this phone. Until then only some are here.'
                  : 'The USDA foods couldn’t be copied to this phone. Close the app and open it again.'}
              </AppText>
            )}
          </View>
        }
        empty={
          <Section>
            <AppText style={styles.empty}>Search for a food, or make a new one.</AppText>
          </Section>
        }
        renderRow={(r) => r.row}
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: 8 },
  note: { paddingHorizontal: 16 },
  empty: { padding: 16 },
});
