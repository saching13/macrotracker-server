import {
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Page,
  Section,
  confirm,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import { recipeMacros } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { Stack, useRouter } from 'expo-router';
import { type ReactNode, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { servingOf } from '../data/foods';
import { useRecipe } from '../data/hooks';
import { useActions } from '../data/provider';
import type { Food, RecipeDetail } from '../data/types';
import { useEditedId } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { DataNotice } from '../ui/data-notice';
import { type Ingredient, useAskIngredient } from './ingredient';
import { fieldText, readAmount, shown } from './numbers';
import { MacroSection, NutrientSections, addUp } from './nutrition';

/** New Recipe and Edit Recipe, as a sheet with Cancel and Save. */
export function RecipeEditor() {
  const id = useEditedId();
  const router = useRouter();
  const recipe = useRecipe(id ?? '');
  // The form stays when its recipe is deleted on another phone, to say so.
  const [opened, setOpened] = useState<RecipeDetail | null>(null);
  if (recipe && !recipe.archived && !opened) setOpened(recipe);

  let body: ReactNode;
  if (recipe !== null && (id === null || opened)) {
    body = (
      <Form
        key={id ?? 'new'}
        stored={opened}
        now={recipe}
        gone={id !== null && (!recipe || recipe.archived)}
      />
    );
  } else {
    body = (
      <>
        <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
        {recipe === null ? (
          <DataNotice />
        ) : (
          <Page>
            <Section>
              <ListRow
                title={
                  recipe
                    ? 'This recipe was deleted.'
                    : 'This recipe isn’t on this phone. It may not have synced yet.'
                }
              />
            </Section>
          </Page>
        )}
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: id === null ? 'New Recipe' : 'Edit Recipe' }} />
      {body}
    </>
  );
}

interface Item {
  key: string;
  food_id: string;
  quantity: number;
  /** What was chosen here; null for a stored one, which only knows its quantity. */
  chosen: Ingredient | null;
}

const itemsOf = (r: RecipeDetail | null): Item[] =>
  (r?.items ?? []).map((i) => ({ key: i.id, food_id: i.food_id, quantity: i.quantity, chosen: null }));

/**
 * The ingredients to save: those the recipe has `now`, which may have synced
 * since the form opened, with only the form's own changes (`items` against
 * `opened`) made to them.
 */
function editedItems(opened: readonly Item[], items: readonly Item[], now: readonly Item[]): Item[] {
  const was = new Map(opened.map((i) => [i.key, i]));
  const is = new Map(items.map((i) => [i.key, i]));
  const changed = (i: Item) => {
    const before = was.get(i.key);
    return !before || before.quantity !== i.quantity || before.food_id !== i.food_id;
  };
  const here = new Set(now.map((i) => i.key));
  return [
    ...now.flatMap((i) => {
      const mine = is.get(i.key);
      if (!mine) return was.has(i.key) ? [] : [i];
      return [changed(mine) ? mine : i];
    }),
    // New ones, and ones changed here that another device removed.
    ...items.filter((i) => !here.has(i.key) && changed(i)),
  ];
}

const contents = (items: readonly Item[]) => JSON.stringify(items.map((i) => [i.food_id, i.quantity]));

function Form({
  stored,
  now,
  gone,
}: {
  /** As it was when editing began; null for a new one. */
  stored: RecipeDetail | null;
  /** As it is now: its foods can still arrive, or change. */
  now: RecipeDetail | undefined;
  gone: boolean;
}) {
  const { scheme } = useAppTheme();
  const largeText = useLargeText();
  const router = useRouter();
  const { saveRecipe, archiveRecipe } = useActions();
  const ask = useAskIngredient();
  const [base] = useState(() => ({
    name: stored?.name ?? '',
    servings: fieldText(stored?.servings ?? 1),
    items: itemsOf(stored),
  }));
  const [name, setName] = useState(base.name);
  const [servingsText, setServings] = useState(base.servings);
  const [items, setItems] = useState(base.items);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ahead of the render, so a double tap saves one recipe.
  const busy = useRef(false);

  const itemsChanged = contents(items) !== contents(base.items);
  const leave = useUnsavedChanges(name !== base.name || servingsText !== base.servings || itemsChanged);

  const foodOf = (i: Item): Food | null =>
    i.chosen?.food ?? now?.items.find((x) => x.food_id === i.food_id)?.food ?? null;
  const missing = items.some((i) => foodOf(i) === null);

  const servings =
    stored && servingsText === base.servings && stored.servings > 0
      ? ({ ok: true, value: stored.servings } as const)
      : readAmount(servingsText);
  const why = !name.trim()
    ? 'Enter a name.'
    : !servings.ok
      ? `Servings: ${servings.reason}`
      : items.length === 0 && (!stored || itemsChanged)
        ? 'Add an ingredient.'
        : itemsChanged && missing
          ? 'One of the ingredients isn’t on this phone, so the recipe can’t be added up. Remove it, or wait for sync.'
          : null;

  const run = async (write: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await write();
      leave(() => router.back());
    } catch (e) {
      busy.current = false;
      setSaving(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const save = () => {
    if (why !== null || !servings.ok) return;
    // Only what was changed here goes over what synced while this was open.
    const input = {
      name: now && name === base.name ? now.name : name,
      servings: now && servingsText === base.servings ? now.servings : servings.value,
      // Left out when they're the same: the totals stay as they were when it was made.
      ...(itemsChanged || !stored
        ? {
            items: editedItems(base.items, items, now ? itemsOf(now) : []).map(
              ({ food_id, quantity, chosen }) => ({ food_id, quantity, save: chosen?.save }),
            ),
          }
        : {}),
    };
    void run(() => saveRecipe(input, stored?.id));
  };
  const remove = async (r: RecipeDetail) => {
    const ok = await confirm({
      title: `Delete “${r.name}”?`,
      message: 'It leaves your recipes. Past diary entries keep their name and numbers.',
      action: 'Delete Recipe',
      destructive: true,
    });
    if (ok) await run(() => archiveRecipe(r.id));
  };

  const item = (chosen: Ingredient, key: string): Item => ({
    key,
    food_id: chosen.food.id,
    quantity: chosen.quantity,
    chosen,
  });
  const removeItem = (key: string) => setItems((all) => all.filter((x) => x.key !== key));
  const add = () => ask({ onDone: (chosen) => setItems((all) => [...all, item(chosen, randomUUID())]) });
  const edit = (i: Item, food: Food) =>
    ask({
      editing: i.chosen ?? {
        food,
        quantity: i.quantity,
        ...servingOf(food, { quantity: i.quantity, serving_label: null, serving_amount: null }),
      },
      onDone: (chosen) => setItems((all) => all.map((x) => (x.key === i.key ? item(chosen, i.key) : x))),
      onRemove: () => removeItem(i.key),
    });

  const nutrition =
    servings.ok && items.length > 0
      ? addUp(
          items.flatMap((i) => {
            const food = foodOf(i);
            return food ? [{ food, quantity: i.quantity }] : [];
          }),
          servings.value,
        )
      : null;
  const macros =
    nutrition && servings.ok
      ? stored && !itemsChanged
        ? recipeMacros({ ...stored, servings: servings.value }, 1)
        : nutrition.macros
      : null;

  const whyNot =
    why && !gone ? (
      <AppText variant="footnote" color="secondaryLabel" testID="save-why" style={styles.note}>
        {`Can’t save yet. ${why}`}
      </AppText>
    ) : null;

  return (
    <Page>
      <HeaderActions
        placement="left"
        actions={[{ label: 'Cancel', disabled: saving, onPress: () => router.back() }]}
      />
      <HeaderActions
        actions={[
          { label: 'Save', prominent: true, disabled: saving || gone || why !== null, onPress: save },
        ]}
      />
      {gone || error ? <ErrorText>{gone ? 'This recipe was deleted.' : error}</ErrorText> : null}
      {largeText ? null : whyNot}
      <View style={styles.part}>
        <Section>
          <FieldRow
            title="Name"
            value={name}
            placeholder="Recipe Name"
            maxLength={300}
            autoFocus={!stored}
            autoCapitalize="words"
            keyboardAppearance={scheme}
            onChangeText={setName}
          />
          <FieldRow
            title="Servings"
            value={servingsText}
            placeholder="How Many It Makes"
            maxLength={20}
            keyboardType="numbers-and-punctuation"
            keyboardAppearance={scheme}
            onChangeText={setServings}
          />
        </Section>
        {/* At large text it would push the field being typed in under the keyboard. */}
        {largeText ? whyNot : null}
        {servings.ok || !servingsText.trim() ? null : <ErrorText>{`Servings: ${servings.reason}`}</ErrorText>}
      </View>
      <Section title="Ingredients">
        {items.map((i) => {
          const food = foodOf(i);
          return food ? (
            <ListRow
              key={i.key}
              title={food.name}
              subtitle={food.brand ?? undefined}
              value={
                i.chosen
                  ? `${shown(i.chosen.amount)} ${i.chosen.option.label}`
                  : `${shown(i.quantity)} ${food.serving_unit}`
              }
              onPress={() => edit(i, food)}
            />
          ) : (
            <ListRow
              key={i.key}
              title="A Food That Isn’t on This Phone"
              subtitle="Tap to remove it."
              onPress={() => {
                void confirm({
                  title: 'Remove This Ingredient?',
                  action: 'Remove Ingredient',
                  destructive: true,
                }).then((ok) => {
                  if (ok) removeItem(i.key);
                });
              }}
            />
          );
        })}
        <ListRow title="Add Ingredient" tone="tint" onPress={add} />
      </Section>
      {macros && nutrition ? (
        <>
          <MacroSection title="Per Serving" macros={macros} />
          <NutrientSections nutrition={missing ? { ...nutrition, partial: true } : nutrition} />
        </>
      ) : null}
      {stored && !gone ? (
        <Section>
          <ListRow
            title="Delete Recipe"
            tone="destructive"
            disabled={saving}
            onPress={() => void remove(stored)}
          />
        </Section>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({ part: { gap: 8 }, note: { paddingHorizontal: 16 } });
