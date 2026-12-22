import {
  AppText,
  GroupedList,
  Loading,
  SearchField,
  Section,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { type ReactNode, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import type { LibraryExercise } from '../../workout/types';
import { setArchived } from '../archive';
import {
  type ExerciseFilter,
  NO_EXERCISE_FILTER,
  archivedSections,
  exerciseSections,
  filterNames,
  sessionCounts,
} from '../list';
import { CatalogHint } from './catalog-hint';
import { ExerciseActions } from './exercise-actions';
import { ExerciseRow } from './exercise-row';

/**
 * The exercise library: the account's own exercises, then the cached catalog,
 * searched and filtered, with how often each was done. Works offline (nothing
 * here calls the server).
 */
export function LibraryScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const [filter, setFilter] = useState<ExerciseFilter>(NO_EXERCISE_FILTER);
  const change = (patch: Partial<ExerciseFilter>) => setFilter((f) => ({ ...f, ...patch }));
  return (
    <>
      <ExerciseActions
        filter={filter}
        onFilter={change}
        archived
        actions={[
          {
            icon: 'add',
            label: 'New Exercise',
            onPress: () => router.push({ pathname: '/exercises/[id]/edit', params: { id: 'new' } }),
          },
          { icon: 'account', label: 'Settings', onPress: () => router.push('/settings') },
        ]}
      />
      <SearchField placeholder="Search Exercises" onChange={(query) => change({ query })} />
      {live && snap?.loaded ? <Library live={live} snap={snap} filter={filter} /> : <Loading />}
    </>
  );
}

function Library({ live, snap, filter }: { live: LiveWorkout; snap: LiveSnapshot; filter: ExerciseFilter }) {
  const router = useRouter();
  const { library, exercises, history } = snap;
  const sections = useMemo(
    () => (filter.archived ? archivedSections(exercises, filter) : exerciseSections(library, filter)),
    [library, exercises, filter],
  );
  const sessions = useMemo(() => sessionCounts(history), [history]);
  const count = sections.reduce((n, s) => n + s.data.length, 0);
  const narrowed = filter.query.trim() !== '' || filterNames({ ...filter, archived: false }).length > 0;
  return (
    <GroupedList
      sections={sections}
      keyOf={(e) => e.id}
      header={
        <View style={styles.header}>
          <AppText
            variant="footnote"
            color="secondaryLabel"
            accessibilityLiveRegion="polite"
            style={styles.count}
          >
            {[count === 1 ? '1 exercise' : `${count} exercises`, ...filterNames(filter)].join(' · ')}
          </AppText>
          {snap.catalogVersion === null ? <CatalogHint /> : null}
        </View>
      }
      empty={
        <Section>
          <AppText style={styles.empty}>
            {narrowed
              ? 'No exercises match.'
              : filter.archived
                ? 'No archived exercises.'
                : 'No exercises yet.'}
          </AppText>
        </Section>
      }
      renderRow={(e) => {
        const row = (
          <ExerciseRow
            exercise={e}
            sessions={sessions.get(e.id) ?? 0}
            chevron={!filter.archived}
            onPress={() => router.push({ pathname: '/exercises/[id]', params: { id: e.id } })}
          />
        );
        return filter.archived ? (
          <Archived exercise={e} onRestore={() => setArchived(live, e.id, false)}>
            {row}
          </Archived>
        ) : (
          row
        );
      }}
    />
  );
}

/** An archived exercise's row, with a button to restore it. */
function Archived({
  exercise,
  onRestore,
  children,
}: {
  exercise: LibraryExercise;
  onRestore: () => Promise<void>;
  children: ReactNode;
}) {
  const stacked = useLargeText();
  const { colors } = useAppTheme();
  const [busy, setBusy] = useState(false);
  return (
    <View testID={`archived-${exercise.id}`} style={stacked ? styles.stacked : styles.beside}>
      <View style={stacked ? null : styles.row}>{children}</View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Restore ${exercise.title}`}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void onRestore().finally(() => setBusy(false));
        }}
        style={({ pressed }) => [styles.restore, pressed ? { backgroundColor: colors.fill } : null]}
      >
        <AppText color="tintText">Restore</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: 8 },
  count: { paddingHorizontal: 16 },
  empty: { padding: 16 },
  beside: { flexDirection: 'row', alignItems: 'center' },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  row: { flex: 1 },
  restore: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
});
