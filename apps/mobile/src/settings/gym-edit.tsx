import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space, typography } from '@macrotracker/design-tokens';
import type { WeightUnit } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Loading, StackPage } from '../stack-page';
import { Segmented } from '../stats/ui/charts';
import { useTheme } from '../theme';
import { Button, Field, SectionHeader } from '../ui';
import type { LiveSnapshot, LiveWorkout } from '../workout/live';
import { useLiveWorkout } from '../workout/provider';
import { pickable } from '../workout/types';
import { ExercisePicker } from '../workout/ui/exercise-picker';
import { ActionSheet } from '../workout/ui/sheet';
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
  const title = id === 'new' ? 'New gym' : 'Edit gym';
  if (!live || !snap?.loaded) return <Loading title={title} />;
  return <Editor live={live} snap={snap} id={id} title={title} />;
}

type Picking = { key: 'bars' | 'machines'; index: number } | null;

function Editor({
  live,
  snap,
  id,
  title,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  id: string;
  title: string;
}) {
  const router = useRouter();
  const { colors, scheme } = useTheme();
  const existing = snap.gyms.find((g) => g.id === id) ?? null;
  const [draft, setDraft] = useState<GymDraft>(() =>
    draftOf(existing ?? starterGym(randomUUID(), snap.prefs.unit)),
  );
  const [active, setActive] = useState(() => (existing ? snap.prefs.gymId === existing.id : true));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [picking, setPicking] = useState<Picking>(null);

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
      () => router.back(),
      (e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const save = () => run(() => gymWrites(draft, snap.settings, active));

  const input = (label: string, value: string, onChange: (v: string) => void, flex = 1, numeric = true) => (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      value={value}
      onChangeText={onChange}
      keyboardType={numeric ? 'decimal-pad' : 'default'}
      keyboardAppearance={scheme}
      placeholderTextColor={colors.tertiaryLabel}
      style={[
        typography.body,
        styles.input,
        { flex, backgroundColor: colors.tertiaryFill, color: colors.label },
      ]}
    />
  );
  const remove = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Remove ${label}`}
      onPress={onPress}
      hitSlop={8}
    >
      <Ionicons name="remove-circle" size={22} color={colors.danger} />
    </Pressable>
  );
  const add = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.add, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Ionicons name="add-circle" size={20} color={colors.kcal} />
      <Text style={[typography.body, { color: colors.kcal }]}>{label}</Text>
    </Pressable>
  );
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
          <Text style={[typography.footnote, { color: colors.label }]}>
            {snap.exercises.get(e)?.title ?? e} ×
          </Text>
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="List an exercise"
        onPress={() => setPicking({ key, index })}
        style={[styles.chip, { backgroundColor: colors.tertiaryFill }]}
      >
        <Text style={[typography.footnote, { color: colors.kcal }]}>+ Exercise</Text>
      </Pressable>
    </View>
  );
  const unitLabel = draft.unit;

  return (
    <StackPage title={title}>
      <Field
        label="Name"
        testID="gym-name"
        value={draft.name}
        onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
      />
      <View style={{ marginTop: space.l }}>
        <Segmented
          name="Gym unit"
          options={['kg', 'lb'] as const}
          labels={{ kg: 'kg', lb: 'lb' }}
          value={draft.unit}
          onChange={(u: WeightUnit) => setDraft((d) => ({ ...d, unit: u }))}
        />
      </View>
      <View style={[styles.line, { marginTop: space.l }]}>
        <Text style={[typography.body, { color: colors.label, flex: 1 }]}>Active gym</Text>
        <Switch accessibilityLabel="Active gym" value={active} onValueChange={setActive} />
      </View>

      <SectionHeader>{`Bars (${unitLabel})`}</SectionHeader>
      {draft.bars.map((b, i) => (
        <View key={i} style={styles.block}>
          <View style={styles.line}>
            {input('Bar name', b.name, (name) => setDraft((d) => updateAt(d, 'bars', i, { name })), 2, false)}
            {input('Weight', b.weight, (weight) => setDraft((d) => updateAt(d, 'bars', i, { weight })))}
            {remove(`bar ${i + 1}`, () => setDraft((d) => removeAt(d, 'bars', i)))}
          </View>
          {i > 0 || b.exercise_ids.length ? exercises('bars', i, b.exercise_ids) : null}
        </View>
      ))}
      {add('Add bar', () => setDraft(addBar))}

      <SectionHeader>Plates (weight, unit, how many)</SectionHeader>
      {draft.plates.map((p, i) => (
        <View key={i} style={styles.line}>
          {input('Plate weight', p.weight, (weight) => setDraft((d) => updateAt(d, 'plates', i, { weight })))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Plate ${i + 1} unit: ${p.unit}`}
            onPress={() => setDraft((d) => updateAt(d, 'plates', i, { unit: p.unit === 'kg' ? 'lb' : 'kg' }))}
            style={[styles.chip, { backgroundColor: colors.fill }]}
          >
            <Text style={[typography.footnote, { color: colors.label }]}>{p.unit}</Text>
          </Pressable>
          {input('Count', p.count, (count) => setDraft((d) => updateAt(d, 'plates', i, { count })))}
          {remove(`plate ${i + 1}`, () => setDraft((d) => removeAt(d, 'plates', i)))}
        </View>
      ))}
      {add('Add plate', () => setDraft(addPlate))}
      <Text style={[typography.footnote, { color: colors.secondaryLabel, marginTop: space.s }]}>
        Plates load in pairs: an odd one out isn’t used.
      </Text>

      <SectionHeader>{`Dumbbells (${unitLabel}: from, to, step)`}</SectionHeader>
      {draft.dumbbells.map((r, i) => (
        <View key={i} style={styles.line}>
          {input('From', r.min, (min) => setDraft((d) => updateAt(d, 'dumbbells', i, { min })))}
          {input('To', r.max, (max) => setDraft((d) => updateAt(d, 'dumbbells', i, { max })))}
          {input('Step', r.step, (step) => setDraft((d) => updateAt(d, 'dumbbells', i, { step })))}
          {remove(`dumbbells ${i + 1}`, () => setDraft((d) => removeAt(d, 'dumbbells', i)))}
        </View>
      ))}
      {add('Add dumbbells', () => setDraft(addDumbbells))}

      <SectionHeader>{`Kettlebells (${unitLabel})`}</SectionHeader>
      <View style={styles.line}>
        {input('Kettlebells, e.g. 8, 12, 16', draft.kettlebells, (kettlebells) =>
          setDraft((d) => ({ ...d, kettlebells })),
        )}
      </View>

      <SectionHeader>{`Machines (${unitLabel})`}</SectionHeader>
      {draft.machines.map((m, i) => (
        <View key={m.id} style={[styles.block, { borderColor: colors.separator }]}>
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
      {add('Add machine', () => setDraft((d) => addMachine(d, randomUUID())))}

      <Field
        label="Notes"
        value={draft.notes}
        onChangeText={(notes) => setDraft((d) => ({ ...d, notes }))}
        multiline
      />

      {error ? (
        <Text
          style={[typography.footnote, { color: colors.danger, marginTop: space.m }]}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: space.xl, gap: space.m }}>
        <Button title="Save" testID="gym-save" disabled={busy} onPress={save} />
        {existing ? (
          <Button title="Delete gym" tone="danger" disabled={busy} onPress={() => setConfirm(true)} />
        ) : null}
      </View>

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
      <ActionSheet
        visible={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete ${existing?.name ?? 'this gym'}?`}
        actions={[
          {
            label: 'Delete gym',
            tone: 'danger',
            onPress: () => run(() => deleteGymWrites(existing!.id, snap.settings)),
          },
        ]}
      />
    </StackPage>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.s, marginTop: space.s },
  block: { marginTop: space.s },
  input: {
    borderRadius: radius.control,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    minHeight: 40,
  },
  add: { flexDirection: 'row', alignItems: 'center', gap: space.s, marginTop: space.m, minHeight: 36 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s },
  chip: {
    borderRadius: radius.control,
    paddingHorizontal: space.m,
    paddingVertical: space.xs,
    minHeight: 32,
    justifyContent: 'center',
  },
});
