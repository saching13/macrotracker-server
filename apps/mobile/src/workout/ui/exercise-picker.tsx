import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { EQUIPMENT, EXERCISE_TYPES, MUSCLE_GROUPS } from '@macrotracker/shared';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ExerciseThumb } from '../../media/ui/exercise-media';
import { useTheme } from '../../theme';
import { Button } from '../../ui';
import { type NewCustomExercise, searchLibrary } from '../library';
import type { LibraryExercise } from '../types';
import { Sheet } from './sheet';

const label = (v: string) => v.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function Chips<T extends string>({
  values,
  value,
  onChange,
  name,
}: {
  values: readonly T[];
  value: T;
  onChange: (v: T) => void;
  name: string;
}) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {values.map((v) => (
        <Pressable
          key={v}
          accessibilityRole="radio"
          accessibilityLabel={`${name}: ${label(v)}`}
          accessibilityState={{ selected: v === value }}
          onPress={() => onChange(v)}
          style={[styles.chip, { backgroundColor: v === value ? colors.label : colors.fill }]}
        >
          <Text
            style={[
              typography.footnote,
              { color: v === value ? colors.secondaryGroupedBackground : colors.label },
            ]}
          >
            {label(v)}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/**
 * Picks an exercise from the library (the cached catalog and custom ones),
 * or makes a custom one. Works offline: nothing here calls the server.
 */
export function ExercisePicker({
  visible,
  title = 'Add exercise',
  library,
  suggestions = [],
  onClose,
  onPick,
  onCreate,
  catalogMissing,
}: {
  visible: boolean;
  title?: string;
  library: ReadonlyMap<string, LibraryExercise>;
  /** Shown first (backup exercises when swapping). */
  suggestions?: LibraryExercise[];
  onClose: () => void;
  onPick: (ex: LibraryExercise) => void;
  onCreate: (e: NewCustomExercise) => Promise<LibraryExercise | null>;
  /** The catalog hasn't been downloaded yet (first launch offline). */
  catalogMissing?: boolean;
}) {
  const { colors, scheme } = useTheme();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<NewCustomExercise>({
    title: '',
    type: 'weight_reps',
    equipment: 'barbell',
    primary_muscle: 'chest',
  });
  const results = useMemo(() => searchLibrary(library, query).slice(0, 200), [library, query]);
  const list = query ? results : [...suggestions, ...results.filter((r) => !suggestions.includes(r))];

  const close = () => {
    setQuery('');
    setCreating(false);
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={close} title={creating ? 'Custom exercise' : title} tall>
      {creating ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <TextInput
            accessibilityLabel="Exercise name"
            placeholder="Name"
            placeholderTextColor={colors.tertiaryLabel}
            keyboardAppearance={scheme}
            value={draft.title}
            onChangeText={(t) => setDraft({ ...draft, title: t })}
            style={[
              typography.body,
              styles.input,
              { color: colors.label, backgroundColor: colors.tertiaryFill },
            ]}
          />
          <Text style={[typography.footnote, styles.group, { color: colors.secondaryLabel }]}>LOGGED AS</Text>
          <Chips
            name="Type"
            values={EXERCISE_TYPES}
            value={draft.type}
            onChange={(type) => setDraft({ ...draft, type })}
          />
          <Text style={[typography.footnote, styles.group, { color: colors.secondaryLabel }]}>EQUIPMENT</Text>
          <Chips
            name="Equipment"
            values={EQUIPMENT}
            value={draft.equipment}
            onChange={(equipment) => setDraft({ ...draft, equipment })}
          />
          <Text style={[typography.footnote, styles.group, { color: colors.secondaryLabel }]}>
            PRIMARY MUSCLE
          </Text>
          <Chips
            name="Muscle"
            values={MUSCLE_GROUPS}
            value={draft.primary_muscle}
            onChange={(primary_muscle) => setDraft({ ...draft, primary_muscle })}
          />
          <View style={styles.buttons}>
            <Button title="Cancel" tone="tonal" onPress={() => setCreating(false)} />
            <Button
              title="Create and add"
              disabled={!draft.title.trim()}
              onPress={() => {
                void onCreate(draft).then((ex) => {
                  if (!ex) return;
                  setDraft({ ...draft, title: '' });
                  setCreating(false);
                  onPick(ex);
                });
              }}
            />
          </View>
        </ScrollView>
      ) : (
        <>
          <TextInput
            accessibilityLabel="Search exercises"
            placeholder="Search"
            placeholderTextColor={colors.tertiaryLabel}
            keyboardAppearance={scheme}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            style={[
              typography.body,
              styles.input,
              { color: colors.label, backgroundColor: colors.tertiaryFill },
            ]}
          />
          {catalogMissing ? (
            <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
              The exercise catalog downloads the first time the phone is online. Custom exercises work now.
            </Text>
          ) : null}
          <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={styles.item}>
            <Text style={[typography.body, { color: colors.kcal, fontWeight: '600' }]}>
              + Custom exercise
            </Text>
          </Pressable>
          <FlatList
            data={list}
            keyExtractor={(e) => e.id}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            initialNumToRender={20}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.title}
                onPress={() => {
                  setQuery('');
                  onPick(item);
                }}
                style={({ pressed }) => [styles.item, styles.row, { opacity: pressed ? 0.6 : 1 }]}
              >
                <ExerciseThumb media={item.catalog?.media ?? []} />
                <View style={{ flex: 1 }}>
                  <Text style={[typography.body, { color: colors.label }]} numberOfLines={1}>
                    {item.title}
                    {suggestions.includes(item) ? '  · backup' : ''}
                  </Text>
                  <Text style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={1}>
                    {label(item.primary_muscle)} · {label(item.equipment)}
                    {item.own && !item.catalog ? ' · custom' : ''}
                  </Text>
                </View>
              </Pressable>
            )}
          />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.l,
    borderRadius: radius.control,
    marginBottom: space.s,
  },
  hint: { marginBottom: space.s },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  item: {
    minHeight: layout.minTouch,
    justifyContent: 'center',
    paddingVertical: space.xs,
  },
  group: { marginTop: space.m, marginBottom: space.xs },
  chips: { gap: space.s, paddingVertical: space.xs },
  chip: {
    paddingHorizontal: space.m,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  buttons: {
    flexDirection: 'row',
    gap: space.m,
    justifyContent: 'flex-end',
    marginTop: space.xl,
  },
});
