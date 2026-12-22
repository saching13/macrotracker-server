import { apple } from '@macrotracker/design-tokens';
import {
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  Icon,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  SwitchRow,
  confirm,
  useAppTheme,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { Stack, useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useUnsavedChanges } from '../navigation/unsaved';
import type { LiveSnapshot, LiveWorkout } from '../workout/live';
import { useLiveWorkout } from '../workout/provider';
import { pickable } from '../workout/types';
import { ExercisePicker } from '../workout/ui/exercise-picker';
import {
  type GymDraft,
  addBar,
  addDumbbells,
  addMachine,
  addPlate,
  deleteGymWrites,
  draftOf,
  gymWrites,
  removeAt,
  starterGym,
  toggleExercise,
  updateAt,
} from './gyms';

/**
 * Adds or edits a gym: its unit, bars, plates (with how many of each),
 * dumbbell runs, kettlebells and machine stacks. A bar or machine can list
 * exercises (a trap bar for deadlifts, the cable stack for rows); the rest
 * use the first bar, or the dumbbells. Saved as one synced row.
 */
export function GymEditScreen({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  return (
    <>
      <Stack.Screen options={{ title: id === 'new' ? 'New Gym' : 'Edit Gym' }} />
      {live && snap?.loaded ? <Editor live={live} snap={snap} id={id} /> : <Loading />}
    </>
  );
}

type Picking = { key: 'bars' | 'machines'; index: number } | null;

const UNITS = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const;

function Editor({ live, snap, id }: { live: LiveWorkout; snap: LiveSnapshot; id: string }) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const existing = snap.gyms.find((g) => g.id === id) ?? null;
  // The gym as it was when editing began, to tell whether anything changed.
  const [base] = useState(() => ({
    draft: draftOf(existing ?? starterGym(randomUUID(), snap.prefs.unit)),
    active: existing ? snap.prefs.gymId === existing.id : true,
  }));
  const [draft, setDraft] = useState<GymDraft>(base.draft);
  const [active, setActive] = useState(base.active);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<Picking>(null);

  const leave = useUnsavedChanges(
    active !== base.active || JSON.stringify(draft) !== JSON.stringify(base.draft),
  );

  const run = (make: () => Parameters<LiveWorkout['save']>[0]) => {
    setError(null);
    let writes;
    try {
      writes = make();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setBusy(true);
    live.save(writes).then(
      () => leave(() => router.back()),
      (e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const save = () => run(() => gymWrites(draft, snap.settings, active));

  const deleteGym = async (gymId: string) => {
    const ok = await confirm({
      title: `Delete ${existing?.name ?? 'This Gym'}?`,
      message: 'Workouts done there stay in your history.',
      action: 'Delete Gym',
      destructive: true,
    });
    if (ok) run(() => deleteGymWrites(gymId, snap.settings));
  };

  const input = (label: string, value: string, onChange: (v: string) => void, flex = 1, numeric = true) => (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      value={value}
      onChangeText={onChange}
      keyboardType={numeric ? 'decimal-pad' : 'default'}
      placeholderTextColor={colors.tertiaryLabel}
      style={[apple.text.body, styles.input, { flex, color: colors.label }]}
    />
  );
  const remove = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Remove ${label}`}
      onPress={onPress}
      style={styles.remove}
    >
      <Icon name="remove" color={colors.red} />
    </Pressable>
  );
  const add = (title: string, onPress: () => void) => <ListRow title={title} tone="tint" onPress={onPress} />;
  const exercises = (key: 'bars' | 'machines', index: number, ids: string[]): ReactNode => (
    <View style={styles.chips}>
      {ids.map((e) => (
        <Pressable
          key={e}
          accessibilityRole="button"
          accessibilityLabel={`Unlist ${snap.exercises.get(e)?.title ?? e}`}
          onPress={() => setDraft((d) => toggleExercise(d, key, index, e))}
          style={[styles.chip, { backgroundColor: colors.fill }]}
        >
          <AppText variant="subheadline">{snap.exercises.get(e)?.title ?? e} ×</AppText>
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="List an exercise"
        onPress={() => setPicking({ key, index })}
        style={styles.chip}
      >
        <AppText variant="subheadline" color="tintText">
          List an Exercise
        </AppText>
      </Pressable>
    </View>
  );

  return (
    <Page>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
      <HeaderActions actions={[{ label: 'Save', prominent: true, disabled: busy, onPress: save }]} />
      <ErrorText>{error}</ErrorText>
      <Section>
        <FieldRow
          title="Name"
          testID="gym-name"
          value={draft.name}
          onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
        />
        <PickerRow
          title="Unit"
          value={draft.unit}
          choices={UNITS}
          onChange={(unit) => setDraft((d) => ({ ...d, unit }))}
        />
        <SwitchRow title="Active Gym" value={active} onChange={setActive} />
      </Section>

      <Section title={`Bars (${draft.unit})`}>
        {draft.bars.map((b, i) => (
          <View key={i} style={styles.block}>
            <View style={styles.line}>
              {input(
                'Bar name',
                b.name,
                (name) => setDraft((d) => updateAt(d, 'bars', i, { name })),
                2,
                false,
              )}
              {input('Weight', b.weight, (weight) => setDraft((d) => updateAt(d, 'bars', i, { weight })))}
              {remove(`bar ${i + 1}`, () => setDraft((d) => removeAt(d, 'bars', i)))}
            </View>
            {i > 0 || b.exercise_ids.length ? exercises('bars', i, b.exercise_ids) : null}
          </View>
        ))}
        {add('Add Bar', () => setDraft(addBar))}
      </Section>

      <Section
        title="Plates"
        footer="Weight, unit and how many. Plates load in pairs: an odd one out isn’t used."
      >
        {draft.plates.map((p, i) => (
          <View key={i} style={[styles.block, styles.line]}>
            {input('Plate weight', p.weight, (weight) =>
              setDraft((d) => updateAt(d, 'plates', i, { weight })),
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Plate ${i + 1} unit: ${p.unit}`}
              onPress={() =>
                setDraft((d) => updateAt(d, 'plates', i, { unit: p.unit === 'kg' ? 'lb' : 'kg' }))
              }
              style={styles.chip}
            >
              <AppText color="tintText">{p.unit}</AppText>
            </Pressable>
            {input('Count', p.count, (count) => setDraft((d) => updateAt(d, 'plates', i, { count })))}
            {remove(`plate ${i + 1}`, () => setDraft((d) => removeAt(d, 'plates', i)))}
          </View>
        ))}
        {add('Add Plate', () => setDraft(addPlate))}
      </Section>

      <Section title={`Dumbbells (${draft.unit})`} footer="The lightest, the heaviest and the step between.">
        {draft.dumbbells.map((r, i) => (
          <View key={i} style={[styles.block, styles.line]}>
            {input('From', r.min, (min) => setDraft((d) => updateAt(d, 'dumbbells', i, { min })))}
            {input('To', r.max, (max) => setDraft((d) => updateAt(d, 'dumbbells', i, { max })))}
            {input('Step', r.step, (step) => setDraft((d) => updateAt(d, 'dumbbells', i, { step })))}
            {remove(`dumbbells ${i + 1}`, () => setDraft((d) => removeAt(d, 'dumbbells', i)))}
          </View>
        ))}
        {add('Add Dumbbells', () => setDraft(addDumbbells))}
      </Section>

      <Section title={`Kettlebells (${draft.unit})`}>
        <View style={[styles.block, styles.line]}>
          {input('Kettlebells, e.g. 8, 12, 16', draft.kettlebells, (kettlebells) =>
            setDraft((d) => ({ ...d, kettlebells })),
          )}
        </View>
      </Section>

      <Section
        title={`Machines (${draft.unit})`}
        footer="A stack’s first pin, last pin and step, or each pin’s weight."
      >
        {draft.machines.map((m, i) => (
          <View key={m.id} style={styles.block}>
            <View style={styles.line}>
              {input(
                'Machine name',
                m.name,
                (name) => setDraft((d) => updateAt(d, 'machines', i, { name })),
                3,
                false,
              )}
              {remove(`machine ${i + 1}`, () => setDraft((d) => removeAt(d, 'machines', i)))}
            </View>
            <View style={styles.line}>
              {input('Stack from', m.min, (min) => setDraft((d) => updateAt(d, 'machines', i, { min })))}
              {input('To', m.max, (max) => setDraft((d) => updateAt(d, 'machines', i, { max })))}
              {input('Step', m.step, (step) => setDraft((d) => updateAt(d, 'machines', i, { step })))}
            </View>
            <View style={styles.line}>
              {input('Or pins: 9, 18, 27', m.pins, (pins) =>
                setDraft((d) => updateAt(d, 'machines', i, { pins })),
              )}
              {input('Add-ons: 2.5', m.add_ons, (add_ons) =>
                setDraft((d) => updateAt(d, 'machines', i, { add_ons })),
              )}
            </View>
            {exercises('machines', i, m.exercise_ids)}
          </View>
        ))}
        {add('Add Machine', () => setDraft((d) => addMachine(d, randomUUID())))}
      </Section>

      <Section title="Notes">
        <TextInput
          accessibilityLabel="Notes"
          value={draft.notes}
          onChangeText={(notes) => setDraft((d) => ({ ...d, notes }))}
          multiline
          style={[apple.text.body, styles.notes, { color: colors.label }]}
        />
      </Section>

      {existing ? (
        <Section>
          <ListRow
            title="Delete Gym"
            tone="destructive"
            disabled={busy}
            onPress={() => void deleteGym(existing.id)}
          />
        </Section>
      ) : null}

      <ExercisePicker
        visible={picking !== null}
        library={pickable(snap.library, snap.prefs)}
        catalogMissing={snap.catalogVersion === null}
        onClose={() => setPicking(null)}
        onCreate={(e) => live.createCustomExercise(e)}
        onPick={(ex) => {
          const at = picking;
          setPicking(null);
          if (at) setDraft((d) => toggleExercise(d, at.key, at.index, ex.id));
        }}
      />
    </Page>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: 16, paddingVertical: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // The line height would push the typed text off center on iOS.
  input: { minHeight: apple.metrics.minTouch, paddingVertical: 0, lineHeight: undefined },
  remove: {
    minWidth: apple.metrics.minTouch,
    minHeight: apple.metrics.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 },
  chip: {
    borderRadius: 22,
    minHeight: apple.metrics.minTouch,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  notes: { minHeight: 88, padding: 16, textAlignVertical: 'top' },
});
