import {
  AppButton,
  AppText,
  ListRow,
  Loading,
  Page,
  Section,
  notify,
  useTextPrompt,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SettingsButton } from '../../navigation/settings-button';
import { newFolder } from '../../routines/list';
import { RoutineFolders } from '../../routines/ui/routine-folders';
import { TodayPlan } from '../../routines/ui/today-plan';
import type { LocalWrite } from '../../sync/types';
import { clock } from '../fields';
import { type LiveWorkout, localDateOf } from '../live';
import { useLiveWorkout } from '../provider';
import type { Session } from '../types';
import { useNow } from './use-now';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The Workout tab: the session in progress or the schedule's session for
 * today, an empty workout, and the routines in their folders. Everything here
 * reads the local database; starting never waits on the network. Failures are
 * alerts: the page scrolls, and a message on it could be out of sight.
 */
export function WorkoutScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { prompt, element } = useTextPrompt();
  // The date rolls over at midnight while the screen is open.
  const today = localDateOf(useNow(true, 60_000));

  /** Whether the writes were saved; else an alert says why. */
  const save = async (writes: LocalWrite[]) => {
    try {
      await live?.save(writes);
      return true;
    } catch (e) {
      notify('Couldn’t Save', message(e));
      return false;
    }
  };
  const askName = (o: { title: string; initial?: string }) =>
    prompt({ ...o, placeholder: 'Name', action: 'Save' });
  const addFolder = async () => {
    const name = await askName({ title: 'New Folder' });
    if (name && live) void save(newFolder(live.getSnapshot().folders, randomUUID(), name));
  };
  const header = (
    <SettingsButton
      before={
        live && snap?.loaded
          ? [
              {
                icon: 'add',
                label: 'Add',
                menu: [
                  {
                    key: 'routine',
                    title: 'New Routine',
                    icon: 'add',
                    onPress: () =>
                      router.push({ pathname: '/routines/[id]/edit', params: { id: randomUUID() } }),
                  },
                  {
                    key: 'folder',
                    title: 'New Folder',
                    icon: 'addFolder',
                    onPress: () => void addFolder(),
                  },
                ],
              },
            ]
          : []
      }
    />
  );
  if (!live || !snap?.loaded) {
    return (
      <>
        {header}
        <Loading />
      </>
    );
  }

  const openWorkout = () => router.navigate('/workout');
  const start = async (begin: (l: LiveWorkout) => Promise<unknown>) => {
    try {
      await begin(live);
      if (live.getSnapshot().session) openWorkout();
      else notify('Couldn’t Start', live.getSnapshot().error ?? 'Try again.');
    } catch (e) {
      notify('Couldn’t Start', message(e));
    }
  };

  return (
    <>
      {header}
      {element}
      <Page>
        {snap.session ? (
          <InProgress session={snap.session} onResume={openWorkout} />
        ) : (
          <>
            <TodayPlan
              snap={snap}
              today={today}
              save={(writes) => {
                try {
                  void save(writes());
                } catch (e) {
                  notify('Couldn’t Save', message(e));
                }
              }}
              onStart={(s) => void start((l) => l.startRoutine(s.routine_id, { slot: s.slot }))}
            />
            <Section>
              <ListRow
                title="Start Empty Workout"
                tone="tint"
                onPress={() => void start((l) => l.quickStart())}
              />
            </Section>
          </>
        )}
        <RoutineFolders
          live={live}
          snap={snap}
          save={save}
          askName={askName}
          onStart={(id) => void start((l) => l.startRoutine(id))}
        />
        {snap.catalogVersion === null && snap.routines.length > 0 ? (
          <AppText variant="footnote" color="secondaryLabel" style={styles.hint}>
            The exercise catalog hasn’t downloaded yet. You can still start a routine; its exercises show as
            “Exercise” until it arrives, then get their names.
          </AppText>
        ) : null}
      </Page>
    </>
  );
}

function InProgress({ session, onResume }: { session: Session; onResume: () => void }) {
  const now = useNow(true);
  const done = session.sets.filter((s) => s.completed_at !== null).length;
  return (
    <Section>
      <View style={styles.card}>
        <AppText variant="subheadline" color="secondaryLabel">
          In Progress
        </AppText>
        <AppText variant="title2">{session.workout.title}</AppText>
        <AppText variant="subheadline" color="secondaryLabel" style={styles.figures}>
          {clock((now - Date.parse(session.workout.started_at)) / 1000)} · {done} of {session.sets.length}{' '}
          sets done
        </AppText>
        <View style={styles.button}>
          <AppButton title="Resume" onPress={onResume} />
        </View>
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 2 },
  figures: { fontVariant: ['tabular-nums'] },
  button: { marginTop: 12 },
  hint: { paddingHorizontal: 16 },
});
