import { AppText, GroupedList, HeaderActions, ListRow, SearchField, Section } from '@macrotracker/native-ui';
import { type ServingOption, defaultAmount, servingOptions } from '@macrotracker/shared';
import { useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFoodSearch, useFoods, useRecentFoods } from '../data/hooks';
import { useReferenceFoods } from '../data/provider';
import type { Food } from '../data/types';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { dropIngredientRequest, ingredientRequest } from './ingredient';
import { useNewFood } from './new-food';
import { shown } from './numbers';

interface Choice {
  key: string;
  food: Food;
  /** Set for a recent food: how much of it last time. */
  last?: { option: ServingOption; amount: number };
}

/**
 * An ingredient's food, the first screen of its sheet. It looks only at foods
 * on this phone; one from Open Food Facts has to be saved before a recipe can
 * use it.
 */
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

  const close = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else router.replace('/');
  }, [navigation, router]);
  useEffect(() => {
    if (!request) close();
  }, [request, close]);
  useEffect(() => () => dropIngredientRequest(request), [request]);

  const open = (food: string, last?: Choice['last']) =>
    // Not `push`: a double tap would open two.
    router.navigate({
      pathname: '/recipes/ingredient-amount',
      params: { food, ...(last ? { serving: last.option.label, amount: String(last.amount) } : {}) },
    });

  if (!found || !recent || !mine) {
    return (
      <>
        <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: close }]} />
        <DataNotice />
      </>
    );
  }
  const choices = (foods: readonly Food[]): Choice[] => foods.map((food) => ({ key: food.id, food }));
  const sections = (
    q
      ? [{ key: 'found', title: 'Foods', data: choices(found.foods) }]
      : [
          {
            key: 'recent',
            title: 'Recent',
            data: recent.map((r): Choice => ({
              key: `recent/${r.key}`,
              food: r.food,
              last: { option: r.option, amount: r.amount },
            })),
          },
          { key: 'mine', title: 'My Foods', data: choices(mine) },
        ]
  ).filter((s) => s.data.length > 0);

  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: close }]} />
      <SearchField placeholder="Search Foods" onChange={setQuery} />
      <GroupedList<Choice>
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
            <AppText style={styles.empty}>
              {q
                ? 'No foods match. To use a product from Open Food Facts, save it from Log Food first.'
                : 'Search for a food, or make a new one.'}
            </AppText>
          </Section>
        }
        renderRow={({ food, last }) => {
          const option = last?.option ?? servingOptions(food.serving_unit, food.servings)[0]!;
          const amount = last?.amount ?? defaultAmount(option, food.serving_qty);
          const kcal =
            food.serving_qty > 0
              ? `${energy.format((food.kcal_per_serving * amount * option.base_amount) / food.serving_qty)} ${energy.unit}`
              : undefined;
          return (
            <ListRow
              title={food.name}
              subtitle={[food.brand, `${shown(amount)} ${option.label}`].filter(Boolean).join(' · ')}
              value={kcal}
              onPress={() => open(food.id, last)}
            />
          );
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: 8 },
  note: { paddingHorizontal: 16 },
  empty: { padding: 16 },
});
