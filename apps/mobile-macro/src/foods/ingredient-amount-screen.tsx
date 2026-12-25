import {
  AppText,
  FieldRow,
  HeaderActions,
  ListRow,
  Page,
  PickerRow,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { type ServingOption, defaultAmount, foodMacros, servingOptions } from '@macrotracker/shared';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useFood } from '../data/hooks';
import type { Food, FoodInput } from '../data/types';
import { OFF_CREDIT } from '../off/food';
import { useOffNutrients } from '../off/hooks';
import { DataNotice } from '../ui/data-notice';
import {
  type Ingredient,
  type IngredientRequest,
  dropIngredientRequest,
  ingredientRequest,
  takeIngredientRequest,
  unsavedFood,
} from './ingredient';
import { fieldText, readAmount, shown } from './numbers';
import { MacroSection } from './nutrition';

/** How much of an ingredient: after its food in the same sheet, or alone when an ingredient is changed. */
export function IngredientAmountScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{
    food?: string;
    serving?: string;
    amount?: string;
    /** One from Open Food Facts, as JSON. */
    product?: string;
  }>();
  const [request] = useState(ingredientRequest);
  const editing = request?.editing;
  const product = editing ? editing.save : params.product && (JSON.parse(params.product) as FoodInput);
  const food = useFood(editing?.food.id ?? params.food ?? '');

  const close = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else router.replace('/');
  }, [navigation, router]);
  useEffect(() => {
    if (!request) close();
  }, [request, close]);
  // The food list under this sheet still waits for its answer.
  useEffect(() => () => (editing ? dropIngredientRequest(request) : undefined), [editing, request]);

  return (
    <>
      <Stack.Screen options={{ title: editing ? 'Edit Ingredient' : 'Add Ingredient' }} />
      {editing ? <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: close }]} /> : null}
      {product && request ? (
        <ProductAmount request={request} product={product} />
      ) : food && request ? (
        <Amount
          request={request}
          food={food}
          start={
            editing ??
            startFrom(food, params.serving, params.amount === undefined ? undefined : Number(params.amount))
          }
        />
      ) : food === undefined ? (
        <Page>
          <Section>
            <ListRow title="This food isn’t on this phone." />
          </Section>
        </Page>
      ) : (
        <DataNotice />
      )}
    </>
  );
}

/** Of a product that isn't saved yet. */
function ProductAmount({ request, product }: { request: IngredientRequest; product: FoodInput }) {
  const nutrients = useOffNutrients(product);
  const save = nutrients ? { ...product, nutrients } : product;
  const food = unsavedFood(save);
  return (
    <Amount
      request={request}
      food={food}
      save={save}
      start={request.editing ?? startFrom(food, undefined, undefined)}
    />
  );
}

/** As it was used last time, or one of its first serving. */
function startFrom(
  food: Food,
  serving: string | undefined,
  amount: number | undefined,
): Pick<Ingredient, 'option' | 'amount'> {
  const options = servingOptions(food.serving_unit, food.servings);
  const last = options.find((o) => o.label === serving);
  if (last && amount !== undefined && amount > 0) return { option: last, amount };
  return { option: options[0]!, amount: defaultAmount(options[0]!, food.serving_qty) };
}

/** "slice (30 g)" for a named serving, "g" for a unit. */
const optionText = (o: ServingOption, unit: string) =>
  o.named ? `${o.label} (${shown(o.base_amount)} ${unit})` : o.label;

const sameOption = (a: ServingOption, b: ServingOption) =>
  a.label === b.label && a.base_amount === b.base_amount && a.named === b.named;

function Amount({
  request,
  food,
  save,
  start,
}: {
  request: IngredientRequest;
  food: Food;
  save?: FoodInput;
  start: Pick<Ingredient, 'option' | 'amount'>;
}) {
  const { scheme } = useAppTheme();
  const navigation = useNavigation();
  // The sheet is a stack of its own, so its parent closes it with the list of foods in it.
  const closeSheet = () => (navigation.getParent() ?? navigation).goBack();
  const [first] = useState(start);
  const [text, setText] = useState(fieldText(first.amount));
  const [option, setOption] = useState(first.option);
  const known = servingOptions(food.serving_unit, food.servings);
  // A serving that has changed since this ingredient was chosen stays on offer.
  const options = known.some((o) => sameOption(o, first.option)) ? known : [first.option, ...known];

  // Untouched, it's the number stored, not the shorter one on the screen.
  const read =
    text === fieldText(first.amount) ? ({ ok: true, value: first.amount } as const) : readAmount(text);
  const quantity = read.ok ? read.value * option.base_amount : null;
  const why = !(food.serving_qty > 0)
    ? 'This food has no serving size, so it can’t be measured. Edit it first.'
    : read.ok
      ? null
      : read.reason;

  const done = () => {
    if (!read.ok || quantity === null || why !== null) return;
    const asked = takeIngredientRequest();
    if (!asked) return;
    closeSheet();
    asked.onDone({ food, option, amount: read.value, quantity, save });
  };
  const remove = () => {
    const asked = takeIngredientRequest();
    if (!asked) return;
    closeSheet();
    asked.onRemove?.();
  };

  return (
    <Page>
      <HeaderActions
        actions={[
          {
            label: request.editing ? 'Done' : 'Add',
            prominent: true,
            disabled: why !== null,
            onPress: done,
          },
        ]}
      />
      <Section title={food.name} footer={food.brand ?? undefined}>
        <FieldRow
          title="Amount"
          value={text}
          autoFocus
          selectTextOnFocus
          maxLength={20}
          // Has the slash, for 1/2.
          keyboardType="numbers-and-punctuation"
          keyboardAppearance={scheme}
          onChangeText={setText}
          onSubmitEditing={done}
        />
        <PickerRow
          title="Serving"
          value={String(options.findIndex((o) => sameOption(o, option)))}
          choices={options.map((o, i) => ({ value: String(i), label: optionText(o, food.serving_unit) }))}
          onChange={(i) => {
            const next = options[Number(i)]!;
            if (sameOption(next, option)) return;
            setOption(next);
            // 100 of the last one isn't 100 of this: 100 g would become 100 cups.
            setText(fieldText(defaultAmount(next, food.serving_qty)));
          }}
        />
      </Section>
      {why ? (
        <AppText variant="footnote" color="secondaryLabel" testID="save-why" style={styles.note}>
          {why}
        </AppText>
      ) : null}
      {quantity !== null && why === null ? (
        <MacroSection title="In This Amount" macros={foodMacros(food, quantity)} />
      ) : null}
      {food.source === 'off' ? (
        <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
          {OFF_CREDIT}
        </AppText>
      ) : null}
      {request.onRemove ? (
        <Section>
          <ListRow title="Remove Ingredient" tone="destructive" onPress={remove} />
        </Section>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({ note: { paddingHorizontal: 16 } });
