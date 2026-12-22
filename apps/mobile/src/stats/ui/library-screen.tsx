import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { EQUIPMENT, EXERCISE_TYPES, MUSCLE_GROUPS } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { ExerciseThumb } from '../../media/ui/exercise-media';
import { useTheme } from '../../theme';
import { useLiveWorkout } from '../../workout/provider';
import { useStatsData } from '../use-stats';
import { type LibraryFilter, NO_FILTER, enumLabel, filterLibrary } from '../view';
import { FilterChips } from './charts';

/**
 * The exercise library: the cached catalog and custom exercises, searched
 * and filtered by muscle, equipment and type, with how often each was done.
 * Works offline (nothing here calls the server).
 */
export function LibraryScreen() {
  const { snap } = useLiveWorkout();
  const data = useStatsData(snap);
  const router = useRouter();
  const { colors, scheme } = useTheme();
  const [filter, setFilter] = useState<LibraryFilter>(NO_FILTER);
  const library = snap?.library;
  const list = useMemo(() => (library ? filterLibrary(library, filter) : []), [library, filter]);
  const sessions = useMemo(() => {
    const n = new Map<string, number>();
    for (const w of data?.workouts ?? []) {
      for (const id of new Set(w.exercises.map((e) => e.exercise_id))) n.set(id, (n.get(id) ?? 0) + 1);
    }
    return n;
  }, [data]);

  if (!snap?.loaded || !library) return <Loading title="Exercises" />;
  const set = (patch: Partial<LibraryFilter>) => setFilter((f) => ({ ...f, ...patch }));

  return (
    <StackPage title="Exercises" scroll={false}>
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        data={list}
        keyExtractor={(e) => e.id}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        initialNumToRender={20}
        contentContainerStyle={{ padding: space.l, paddingBottom: space.xl * 3 }}
        ListHeaderComponent={
          <View style={{ gap: space.s, marginBottom: space.m }}>
            <TextInput
              accessibilityLabel="Search exercises"
              placeholder="Search"
              placeholderTextColor={colors.tertiaryLabel}
              keyboardAppearance={scheme}
              value={filter.query}
              onChangeText={(query) => set({ query })}
              autoCorrect={false}
              style={[
                typography.body,
                styles.search,
                { backgroundColor: colors.tertiaryFill, color: colors.label },
              ]}
            />
            <FilterChips
              name="Muscles"
              values={MUSCLE_GROUPS}
              value={filter.muscle}
              onChange={(muscle) => set({ muscle })}
            />
            <FilterChips
              name="Equipment"
              values={EQUIPMENT}
              value={filter.equipment}
              onChange={(equipment) => set({ equipment })}
            />
            <FilterChips
              name="Types"
              values={EXERCISE_TYPES}
              value={filter.type}
              onChange={(type) => set({ type })}
            />
            <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
              {list.length === 1 ? '1 exercise' : `${list.length} exercises`}
            </Text>
          </View>
        }
        ListEmptyComponent={
          <Text style={[typography.body, { color: colors.secondaryLabel }]}>
            {library.size === 0
              ? 'The exercise catalog downloads the first time the phone is online. Custom exercises show here too.'
              : 'No exercises match.'}
          </Text>
        }
        renderItem={({ item }) => {
          const n = sessions.get(item.id) ?? 0;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={item.title}
              onPress={() => router.push({ pathname: '/exercises/[id]', params: { id: item.id } })}
              style={({ pressed }) => [
                styles.item,
                { backgroundColor: colors.secondaryGroupedBackground, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <ExerciseThumb media={item.catalog?.media ?? []} />
              <View style={{ flex: 1 }}>
                <Text style={[typography.body, { color: colors.label }]} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={1}>
                  {enumLabel(item.primary_muscle)} · {enumLabel(item.equipment)}
                  {item.catalog ? '' : ' · Custom'}
                </Text>
              </View>
              {n > 0 ? (
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                  {n === 1 ? '1 session' : `${n} sessions`}
                </Text>
              ) : null}
            </Pressable>
          );
        }}
      />
    </StackPage>
  );
}

const styles = StyleSheet.create({
  search: { minHeight: layout.minTouch, paddingHorizontal: space.l, borderRadius: radius.control },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
    borderRadius: radius.card,
    marginBottom: space.s,
  },
});
