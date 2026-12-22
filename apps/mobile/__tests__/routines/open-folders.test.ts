import { groupRoutines } from '../../src/routines/list';
import {
  NO_FOLDER,
  firstOpen,
  readOpen,
  saveOpen,
  stillOpen,
  toggleOpen,
} from '../../src/routines/open-folders';
import type { RoutineFolderRow, RoutineRow, WorkoutRow } from '../../src/workout/types';
import { ManualClock } from '../../test/timers';
import { workoutPhone } from '../../test/workout';

const folder = (id: string, position: number): RoutineFolderRow => ({ id, title: id, position });
const routine = (id: string, folder_id: string | null): RoutineRow => ({
  id,
  folder_id,
  title: id,
  notes: null,
  position: 0,
});
const did = (routine_id: string | null, started_at: string) => ({ routine_id, started_at }) as WorkoutRow;
const groups = groupRoutines(
  [folder('arms', 0), folder('legs', 1)],
  [routine('curls', 'arms'), routine('squats', 'legs'), routine('walk', null)],
);

describe('the first time', () => {
  it('opens the folder of the routine done last', () => {
    const done = [
      did('squats', '2026-12-02T08:00:00Z'),
      did('curls', '2026-12-01T08:00:00Z'),
      did(null, '2026-12-03T08:00:00Z'),
    ];
    expect(firstOpen(groups, done)).toEqual(['legs']);
    expect(firstOpen(groups, [did('walk', '2026-12-04T08:00:00Z')])).toEqual([NO_FOLDER]);
  });

  it('opens the first folder with nothing done, or only routines since deleted', () => {
    expect(firstOpen(groups, [])).toEqual(['arms']);
    expect(firstOpen(groups, [did('gone', '2026-12-04T08:00:00Z')])).toEqual(['arms']);
    expect(firstOpen([], [])).toEqual([]);
  });
});

it('opens Not in a Folder when an open folder is gone: its routines are there now', () => {
  expect(stillOpen(['arms', 'deleted'], groups)).toEqual(['arms', NO_FOLDER]);
  expect(stillOpen(['deleted', NO_FOLDER], groups)).toEqual([NO_FOLDER]);
  expect(stillOpen(['legs'], groups)).toEqual(['legs']);
  expect(stillOpen([], groups)).toEqual([]);
});

it('toggles one folder and leaves the others', () => {
  expect(toggleOpen(['arms'], 'legs')).toEqual(['arms', 'legs']);
  expect(toggleOpen(['arms', 'legs'], 'arms')).toEqual(['legs']);
});

it('is remembered on the phone, all closed included, and not synced', async () => {
  const p = await workoutPhone(new ManualClock());
  expect(await readOpen(p.live.kv)).toBeNull();
  await saveOpen(p.live.kv, []);
  const again = await workoutPhone(new ManualClock(), { bytes: p.kill() });
  expect(await readOpen(again.live.kv)).toEqual([]);
  again.live.stop();
});
