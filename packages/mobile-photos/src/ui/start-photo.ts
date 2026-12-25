import { notify } from '@macrotracker/native-ui';
import { type PickResult, pickPhoto } from '../device';
import type { Picked } from '../pipeline';

export type Pick = (source: 'camera' | 'library') => Promise<PickResult>;

/** Takes a photo or chooses one. Null when there's none; an alert says why, wherever the screen is scrolled to. */
export async function startPhoto(
  source: 'camera' | 'library',
  pick: Pick = pickPhoto,
): Promise<Picked | null> {
  let r: PickResult;
  try {
    r = await pick(source);
  } catch {
    notify(source === 'camera' ? 'Couldn’t Open the Camera' : 'Couldn’t Open Your Photos');
    return null;
  }
  if (r.kind === 'denied') {
    notify('No Access to the Camera', 'Allow camera access in Settings to take progress photos.');
  }
  return r.kind === 'picked' ? r.photo : null;
}
