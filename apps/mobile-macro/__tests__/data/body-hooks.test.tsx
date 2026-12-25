import { act, render, waitFor } from '@testing-library/react-native';
import { useInsights, useInsightsRange, useMetrics } from '../../src/data/body-hooks';
import { usePhotoPoses } from '../../src/data/hooks';
import { type Actions, MacroDataProvider, useActions } from '../../src/data/provider';
import { SessionProvider } from '../../src/session';
import { SyncProvider } from '../../src/sync/provider';
import { localDate } from '../../src/time';
import { startNetwork } from '../../test/network';
import { writePref } from '../../src/prefs/prefs';

/* The hooks and the actions inside the app's own providers. */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));

let actions: Actions;
let metrics: ReturnType<typeof useMetrics>;
let insights: ReturnType<typeof useInsights>;
let range: ReturnType<typeof useInsightsRange>;
let poses: ReturnType<typeof usePhotoPoses>;
function Probe() {
  actions = useActions();
  metrics = useMetrics();
  insights = useInsights();
  range = useInsightsRange();
  poses = usePhotoPoses();
  return null;
}
const start = async () => {
  const { db } = await startNetwork();
  writePref(db, 'photo_poses', ['other'] as never); // nothing usable
  await render(
    <SessionProvider>
      <SyncProvider>
        <MacroDataProvider>
          <Probe />
        </MacroDataProvider>
      </SyncProvider>
    </SessionProvider>,
  );
  await waitFor(() => expect(insights).not.toBeNull());
};

it('measurements, their settings and the range are live', async () => {
  await start();
  const today = localDate(new Date());
  expect([metrics!.visible, range, insights!.isEmpty]).toEqual([['waist', 'body_fat'], 'days30', true]);
  await act(() => actions.saveMeasurements(today, { waist: 84 }));
  const [point] = metrics!.series.waist!;
  expect(point).toMatchObject({ date: today, value: 84 });
  let deleted: Awaited<ReturnType<Actions['deleteMeasurement']>>;
  await act(async () => void (deleted = await actions.deleteMeasurement(point!.id!)));
  expect(metrics!.series.waist).toEqual([]);
  await act(() => actions.restoreMeasurement(deleted));
  expect(metrics!.series.waist).toEqual([point]);
  await act(() => actions.setMetricVisible('waist', false));
  expect([metrics!.visible, metrics!.pinned]).toEqual([['body_fat'], ['body_fat']]);
  await act(() => actions.setInsightsRange('all'));
  expect(range).toBe('all');
});

it('the poses offered are this phone’s, one at least', async () => {
  await start();
  expect(poses).toEqual(['front', 'side', 'back']);
  await act(() => actions.setPhotoPoses(['back', 'front']));
  expect(poses).toEqual(['front', 'back']);
  await expect(actions.setPhotoPoses([])).rejects.toThrow('Keep at least one pose.');
  expect(poses).toEqual(['front', 'back']);
});
