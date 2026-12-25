/* Long work in short steps, so the screen goes on drawing and Cancel is heard. */

/** The person tapped Cancel, or left. */
export class Canceled extends Error {
  override readonly name = 'Canceled';
}

/** Called often during long work: rests now and then, and throws `Canceled` once it's not wanted. */
export type Pause = () => Promise<void>;

export function steps(signal?: AbortSignal, everyMs = 30): Pause {
  let next = Date.now() + everyMs;
  return async () => {
    if (Date.now() < next) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    stopIfCanceled(signal);
    next = Date.now() + everyMs;
  };
}

export function stopIfCanceled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Canceled();
}

/** Time for what was just set to be on the screen, before work that can't rest. */
export async function drawn(signal?: AbortSignal): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 60));
  stopIfCanceled(signal);
}
