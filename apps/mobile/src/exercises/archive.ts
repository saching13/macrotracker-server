import { notify } from '@macrotracker/native-ui';
import { exerciseWrite } from '../workout/library';
import type { LiveWorkout } from '../workout/live';

/** Archives an exercise or restores it. A failure shows as an alert: its button may be in the bar or a long list. */
export async function setArchived(live: LiveWorkout, id: string, archived: boolean): Promise<void> {
  // Its row as it is now, not when the screen was drawn.
  const own = live.getSnapshot().exercises.get(id)?.own;
  if (!own) return;
  try {
    await live.save([exerciseWrite(own, { archived })]);
  } catch (e) {
    notify(
      archived ? `Couldn’t Archive ${own.title}` : `Couldn’t Restore ${own.title}`,
      e instanceof Error ? e.message : String(e),
    );
  }
}
