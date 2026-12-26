import { apple } from '@macrotracker/design-tokens';
import {
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  Icon,
  ListRow,
  Page,
  PickerRow,
  Section,
  confirm,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import { NUTRIENTS, units } from '@macrotracker/shared';
import { Stack, useRouter } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useFood, useFoodByBarcode } from '../data/hooks';
import { useActions, useReferenceFoods } from '../data/provider';
import type { Food } from '../data/types';
import { useReadBarcode } from '../log/read-barcode';
import { routes, useEditedId, useNewFoodStart } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import {
  type FoodDraft,
  type FoodStart,
  type FormPart,
  MACRO_FIELDS,
  type NumberKey,
  OTHER_LABEL_FIELDS,
  baseUnitOf,
  calorieMismatch,
  checkFood,
  foodDraft,
  servingOf,
  unitOf,
} from './food-form';
import { dropNewFood, finishNewFood, newFoodRequest } from './new-food';
import { ServingFields } from './serving-fields';

/**
 * New Food and Edit Food, as a sheet with Cancel and Save. A USDA food can't
 * be changed, so its form makes an own copy instead.
 */
export function FoodEditor() {
  const id = useEditedId();
  const start = useNewFoodStart();
  const router = useRouter();
  const food = useFood(id ?? '');
  const copying = useReferenceFoods() === 'copying';
  // The form stays when its food is deleted on another phone, to say so.
  const [opened, setOpened] = useState<Food | null>(null);
  const editable = food && !food.archived && food.source !== 'indb' ? food : null;
  if (editable && !opened) setOpened(editable);

  let body: ReactNode;
  if (food === null) body = <Closed onClose={() => router.back()} />;
  else if (id === null) {
    body = <Form key="new" start={start} />;
  } else if (opened?.reference) body = <Form key={id} start={{ ...opened, servings: [] }} copy />;
  else if (opened) body = <Form key={id} start={opened} food={opened} gone={!food || food.archived} />;
  else {
    body = (
      <Closed onClose={() => router.back()}>
        {food?.source === 'indb'
          ? 'Foods from the Indian recipe collection can’t be edited or copied: its license keeps them on this phone.'
          : food
            ? 'This food was deleted.'
            : copying
              ? 'The USDA foods are still being copied to this phone. Try again in a moment.'
              : 'This food isn’t on this phone. It hasn’t synced yet, or was made in another account.'}
      </Closed>
    );
  }
  return (
    <>
      <Stack.Screen options={{ title: id === null || opened?.reference ? 'New Food' : 'Edit Food' }} />
      {body}
    </>
  );
}

/** No form: only why, and a way out. */
function Closed({ onClose, children }: { onClose: () => void; children?: string }) {
  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: onClose }]} />
      {children ? (
        <Page>
          <Section>
            <ListRow title={children} />
          </Section>
        </Page>
      ) : (
        <DataNotice />
      )}
    </>
  );
}

const UNITS = [
  { value: 'g', label: 'g' },
  { value: 'ml', label: 'ml' },
  { value: 'named', label: 'Named Serving' },
] as const;
const WEIGHT_UNITS = units.SERVING_WEIGHT_UNITS.map(([value]) => ({ value, label: value }));

/** 100 g, but 1 slice: a new food's untouched amount follows the unit picked. */
function usualAmount(d: FoodDraft, unit: FoodDraft['unit']): string {
  const usual = (u: FoodDraft['unit']) => (u === 'named' ? '1' : '100');
  return d.qty === usual(d.unit) ? usual(unit) : d.qty;
}

function Form({
  start,
  food,
  copy = false,
  gone = false,
}: {
  start: FoodStart;
  /** The own food being edited; left out for a new one. */
  food?: Food;
  /** A new food filled in from a USDA one. */
  copy?: boolean;
  gone?: boolean;
}) {
  const { colors, scheme } = useAppTheme();
  const readBarcode = useReadBarcode();
  const largeText = useLargeText();
  const router = useRouter();
  const { saveFood, archiveFood } = useActions();
  // As it was when the form opened: the numbers typed are in it.
  const energy = useEnergy();
  const [energyUnit] = useState(energy.unit);
  const [base] = useState(() => foodDraft(start, energyUnit));
  const [draft, setDraft] = useState<FoodDraft>(base);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ahead of the render, so a double tap saves one food.
  const busy = useRef(false);
  const change = (patch: Partial<FoodDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setNumber = (key: NumberKey, text: string) =>
    setDraft((d) => ({ ...d, numbers: { ...d.numbers, [key]: text } }));

  const [request] = useState(() => (food || copy ? null : newFoodRequest()));
  useEffect(() => () => dropNewFood(request), [request]);

  const leave = useUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(base));
  // Only a stored food's own numbers are kept behind what's shown; a found label's are taken as shown, rounded.
  const check = checkFood(draft, food || copy ? start : {}, energyUnit);
  const mismatch = calorieMismatch(draft, energyUnit);
  const same = useFoodByBarcode(draft.barcode.replace(/[\s-]/g, ''));
  const twin = draft.barcode.trim() !== '' && same && same.id !== food?.id ? same : null;

  const run = async (write: () => Promise<unknown>, then: (result: unknown) => void) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await write();
      leave(() => {
        router.back();
        then(result);
      });
    } catch (e) {
      busy.current = false;
      setSaving(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const save = () => {
    if (!check.ok) return;
    void run(
      () => saveFood(check.food, food?.id, food),
      (id) => {
        if (request) finishNewFood(id as string);
      },
    );
  };
  const remove = async (f: Food) => {
    const ok = await confirm({
      title: `Delete “${f.name}”?`,
      message: 'It leaves your foods and searches. Diary entries and recipes with it stay as they are.',
      action: 'Delete Food',
      destructive: true,
    });
    if (ok) {
      await run(
        () => archiveFood(f.id),
        () => undefined,
      );
    }
  };

  /** What's wrong with something typed in this part, right under it; the page's top says it too. */
  const problemIn = (part: FormPart) =>
    !check.ok && check.typed && check.part === part ? <ErrorText>{check.reason}</ErrorText> : null;
  const numberRow = (key: NumberKey, name: string, unit: string, required: boolean) => (
    <FieldRow
      key={key}
      title={`${name} (${unit})`}
      value={draft.numbers[key] ?? ''}
      placeholder={required ? 'Required' : 'Not Known'}
      keyboardType="decimal-pad"
      keyboardAppearance={scheme}
      maxLength={20}
      onChangeText={(text) => setNumber(key, text)}
    />
  );
  const nutrientRows = (group: 'mineral' | 'vitamin') =>
    NUTRIENTS.filter((n) => n.group === group).map((n) => numberRow(n.key, n.name, n.unit, false));
  const known = NUTRIENTS.filter((n) => draft.numbers[n.key]?.trim()).length;
  const why = gone ? null : check.ok ? null : check.reason;

  const whyNot = why ? (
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
        actions={[{ label: 'Save', prominent: true, disabled: saving || gone || !check.ok, onPress: save }]}
      />
      {copy ? (
        <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
          USDA foods can’t be changed. Saving makes your own copy in My Foods.
        </AppText>
      ) : null}
      {gone || error ? <ErrorText>{gone ? 'This food was deleted.' : error}</ErrorText> : null}
      {largeText ? null : whyNot}

      <View style={styles.part}>
        <Section>
          <FieldRow
            title="Name"
            value={draft.name}
            placeholder="Food Name"
            maxLength={300}
            autoFocus={!food && !start.name}
            autoCapitalize="words"
            keyboardAppearance={scheme}
            onChangeText={(name) => change({ name })}
          />
          <FieldRow
            title="Brand"
            value={draft.brand}
            placeholder="Optional"
            maxLength={200}
            autoCapitalize="words"
            keyboardAppearance={scheme}
            onChangeText={(brand) => change({ brand })}
          />
          <FieldRow
            title="Barcode"
            value={draft.barcode}
            placeholder="Optional"
            maxLength={64}
            keyboardType="number-pad"
            keyboardAppearance={scheme}
            onChangeText={(barcode) => change({ barcode })}
            accessory={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Scan Barcode"
                onPress={() => readBarcode((barcode) => change({ barcode }))}
                style={({ pressed }) => [styles.scan, pressed ? styles.pressed : null]}
              >
                <Icon name="barcode" color={colors.tint} />
              </Pressable>
            }
          />
        </Section>
        {/* At large text it would push the field being typed in under the keyboard. */}
        {largeText ? whyNot : null}
        {problemIn('about')}
        {twin ? (
          <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
            {`“${twin.name}” has this barcode already.`}
          </AppText>
        ) : null}
      </View>

      <View style={styles.part}>
        <Section
          title="Serving"
          footer={`The numbers below are for this much. Changing it leaves them as they are.${food ? ' A saved food’s unit can’t change, because your diary and recipes count in it.' : ''}${!food && draft.unit === 'named' ? ' With its weight, you can also log the food in g, oz or any other unit.' : ''}`}
        >
          <FieldRow
            title="Amount"
            accessibilityLabel="Serving Amount"
            value={draft.qty}
            placeholder="Required"
            // Has the slash, for 1/2.
            keyboardType="numbers-and-punctuation"
            keyboardAppearance={scheme}
            maxLength={20}
            onChangeText={(qty) => change({ qty })}
          />
          {food ? (
            <ListRow title="Unit" value={unitOf(draft)} />
          ) : (
            <PickerRow
              title="Unit"
              value={draft.unit}
              choices={UNITS}
              onChange={(unit) => change({ unit, qty: usualAmount(draft, unit) })}
            />
          )}
          {food ? (
            <ListRow
              title="New Food in Another Unit"
              tone="tint"
              disabled={saving}
              // Not `push`: a double tap would open two.
              onPress={() => router.navigate(routes.newFood({ name: draft.name.trim() || food.name }))}
            />
          ) : draft.unit === 'named' ? (
            <FieldRow
              title="Serving Name"
              value={draft.unitName}
              placeholder="Slice"
              maxLength={32}
              autoCapitalize="none"
              keyboardAppearance={scheme}
              onChangeText={(unitName) => change({ unitName })}
            />
          ) : null}
          {!food && draft.unit === 'named' ? (
            <FieldRow
              title="Weight"
              accessibilityLabel="Serving Weight"
              value={draft.weight}
              placeholder="Optional"
              keyboardType="numbers-and-punctuation"
              keyboardAppearance={scheme}
              maxLength={20}
              onChangeText={(weight) => change({ weight })}
            />
          ) : null}
          {!food && draft.unit === 'named' ? (
            <PickerRow
              title="Weight Unit"
              value={draft.weightUnit}
              choices={WEIGHT_UNITS}
              onChange={(weightUnit) => change({ weightUnit })}
            />
          ) : null}
        </Section>
        {problemIn('serving')}
      </View>

      <View style={styles.part}>
        <Section title={`Nutrition for ${servingOf(draft)}`}>
          {MACRO_FIELDS.map((f) => numberRow(f.key, f.name, f.unit === 'kcal' ? energyUnit : f.unit, true))}
        </Section>
        {problemIn('macros')}
        {mismatch === null ? null : (
          <AppText variant="footnote" color="secondaryLabel" testID="calorie-hint" style={styles.note}>
            {`These macros usually come to about ${energy.format(mismatch)} ${energy.unit}. Check the label, or save it as it is.`}
          </AppText>
        )}
      </View>

      <View style={styles.part}>
        <Section title="Rest of the Label" footer="Leave blank what isn’t known. 0 means there’s none.">
          {OTHER_LABEL_FIELDS.map((f) => numberRow(f.key, f.name, f.unit, false))}
        </Section>
        {problemIn('label')}
      </View>

      {more ? (
        <View style={styles.part}>
          <Section title="Minerals">{nutrientRows('mineral')}</Section>
          <Section title="Vitamins">{nutrientRows('vitamin')}</Section>
          {problemIn('nutrients')}
        </View>
      ) : (
        <Section>
          <ListRow
            title="Minerals and Vitamins"
            value={known > 0 ? `${known} Entered` : 'None'}
            onPress={() => setMore(true)}
          />
        </Section>
      )}

      <View style={styles.part}>
        <ServingFields
          servings={draft.servings}
          unit={baseUnitOf(draft)}
          onChange={(fn) => setDraft((d) => ({ ...d, servings: fn(d.servings) }))}
        />
        {problemIn('servings')}
      </View>

      {food && !gone ? (
        <Section footer="Changes count from now on. Past diary entries keep their numbers.">
          <ListRow
            title="Delete Food"
            tone="destructive"
            disabled={saving}
            onPress={() => void remove(food)}
          />
        </Section>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  part: { gap: 8 },
  note: { paddingHorizontal: 16 },
  // Its tap area reaches the row's edge.
  scan: {
    minWidth: apple.metrics.minTouch,
    minHeight: apple.metrics.minTouch,
    marginRight: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
});
