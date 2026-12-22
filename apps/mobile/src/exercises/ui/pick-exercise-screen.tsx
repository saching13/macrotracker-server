import {
  AppText,
  GroupedList,
  HeaderActions,
  ListRow,
  Loading,
  SearchField,
  Section,
} from '@macrotracker/native-ui';
import { Stack, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LiveSnapshot } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { pickable } from '../../workout/types';
import { type ExerciseFilter, NO_EXERCISE_FILTER, exerciseSections, sessionCounts } from '../list';
import { type PickRequest, currentPick, dropPick, finishPick } from '../pick';
import { CatalogHint } from './catalog-hint';
import { ExerciseActions } from './exercise-actions';
import { ExerciseRow } from './exercise-row';

/** The exercise list as a sheet, to pick one for the screen that asked (`usePickExercise`). */
export function PickExerciseScreen() {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  const navigation = useNavigation();
  const [request] = useState(currentPick);
  const [filter, setFilter] = useState<ExerciseFilter>(NO_EXERCISE_FILTER);
  const loaded = snap?.loaded ?? false;

  // This sheet, not whatever is in front: a relaunch opens a running workout over it.
  const close = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else router.replace('/');
  }, [navigation, router]);
  const cancel = () => {
    dropPick(currentPick());
    close();
  };
  useEffect(() => {
    if (loaded && !request) close();
  }, [loaded, request, close]);
  useEffect(() => () => dropPick(request), [request]);

  return (
    <>
      <Stack.Screen options={{ title: request?.title ?? 'Add Exercise' }} />
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: cancel }]} />
      <ExerciseActions filter={filter} onFilter={(patch) => setFilter((f) => ({ ...f, ...patch }))} />
      <SearchField placeholder="Search Exercises" onChange={(query) => setFilter((f) => ({ ...f, query }))} />
      {snap?.loaded && request ? (
        <Choices
          snap={snap}
          request={request}
          filter={filter}
          onPick={(id) => {
            // Answered already: a second tap while the sheet closes. A double tap that
            // opened this asked twice, and the later request is the one to answer.
            if (!currentPick()) return;
            close();
            finishPick(id);
          }}
        />
      ) : (
        <Loading />
      )}
    </>
  );
}

function Choices({
  snap,
  request,
  filter,
  onPick,
}: {
  snap: LiveSnapshot;
  request: PickRequest;
  filter: ExerciseFilter;
  onPick: (id: string) => void;
}) {
  const router = useRouter();
  const { library, prefs, history } = snap;
  const sections = useMemo(() => {
    // A backup chosen for this exercise is offered even when its kind is off.
    const offered = new Map(pickable(library, prefs));
    for (const id of request.suggestions ?? []) {
      const e = library.get(id);
      if (e) offered.set(id, e);
    }
    return exerciseSections(offered, filter, request);
  }, [library, prefs, filter, request]);
  const sessions = useMemo(() => sessionCounts(history), [history]);
  return (
    <GroupedList
      sections={sections}
      keyOf={(e) => e.id}
      header={
        <View style={styles.header}>
          <Section>
            <ListRow
              title="New Exercise"
              tone="tint"
              onPress={() =>
                router.navigate({ pathname: '/exercises/[id]/edit', params: { id: 'new', pick: '1' } })
              }
            />
          </Section>
          {snap.catalogVersion === null ? <CatalogHint /> : null}
        </View>
      }
      empty={
        <Section>
          <AppText style={styles.empty}>
            {library.size === 0 ? 'No exercises yet.' : 'No exercises match.'}
          </AppText>
        </Section>
      }
      renderRow={(e) => (
        <ExerciseRow exercise={e} sessions={sessions.get(e.id) ?? 0} onPress={() => onPick(e.id)} />
      )}
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: 8 },
  empty: { padding: 16 },
});
