import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import type { useSyncExternalStore as UseStore } from 'react';
import { Alert, type Pressable as P, type Text as T } from 'react-native';
import type { LiveWorkout } from '../../src/workout/live';
import { FinishScreen } from '../../src/workout/ui/finish-screen';
import { LiveScreen } from '../../src/workout/ui/live-screen';
import { ManualClock } from '../../test/timers';
import { libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* The live workout and Finish in the real navigator: what's on top, what closes, and what the bar says. */

jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
// The bar's buttons are native views; stand-ins render them in the screen.
jest.mock('@macrotracker/native-ui', () => {
  const { Pressable, Text } = jest.requireActual<{ Pressable: typeof P; Text: typeof T }>('react-native');
  return {
    ...jest.requireActual<object>('@macrotracker/native-ui'),
    HeaderActions: ({ actions }: { actions: { label: string; disabled?: boolean; onPress: () => void }[] }) =>
      actions.map((a) => (
        <Pressable key={a.label} accessibilityRole="button" disabled={a.disabled} onPress={a.onPress}>
          <Text>{a.label}</Text>
        </Pressable>
      )),
  };
});
let mockLive: LiveWorkout | null = null;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  return {
    useLiveWorkout: () => {
      const live = mockLive!;
      return { live, snap: useSyncExternalStore(live.subscribe, live.getSnapshot) };
    },
  };
});

let p: WorkoutPhone;
beforeEach(async () => {
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-01' });
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
  await p.live.startRoutine(p.live.getSnapshot().routines[0]!.id);
  await p.live.toggleSet(p.live.getSnapshot().session!.sets[0]!.id);
  await renderRouter(
    { _layout: () => <Stack />, index: () => null, workout: LiveScreen, finish: FinishScreen },
    { initialUrl: '/' },
  );
  await act(async () => router.push('/workout'));
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});
const openFinish = () => act(async () => router.push('/finish'));

it('a saved workout’s bar says so, without the running workout’s menu', async () => {
  expect(screen.getByLabelText('Push A options')).toBeTruthy();
  await act(async () => void (await p.live.finish({ title: 'Push A', notes: null })));
  expect(screen.queryByLabelText('Push A options')).toBeNull();
});

it('a workout ended on another device while Finish is open still closes afterwards', async () => {
  await openFinish();
  await act(() => p.live.discard());
  expect(screen).toHavePathname('/finish');
  await act(async () => router.back());
  await waitFor(() => expect(screen).toHavePathname('/'));
});

it('Finish asks before dropping what was typed', async () => {
  const ask = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await openFinish();
  await act(async () => router.back());
  expect(screen).toHavePathname('/workout'); // nothing typed: no question
  await openFinish();
  await fireEvent.changeText(screen.getByLabelText('Notes'), 'Slept badly');
  await act(async () => router.back());
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/finish');
  expect(screen.getByLabelText('Notes').props.value).toBe('Slept badly');
});

it('Finish can’t be closed while it saves, then shows the summary', async () => {
  await openFinish();
  await fireEvent.changeText(screen.getByLabelText('Notes'), 'Good');
  const write = p.store.write.bind(p.store);
  let go = () => undefined as void;
  jest.spyOn(p.store, 'write').mockImplementationOnce(async (w) => {
    await new Promise<void>((r) => (go = r));
    return write(w);
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await act(async () => router.back());
  expect(screen).toHavePathname('/finish');
  await act(async () => go());
  await waitFor(() => expect(screen).toHavePathname('/workout'));
  expect(p.live.getSnapshot().past.workouts[0]).toMatchObject({ notes: 'Good' });
});
