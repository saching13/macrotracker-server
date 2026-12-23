import type { Amount } from '@macrotracker/shared';

/** More than anyone eats of anything: a slip of the finger. As in the food form. */
const MOST = 100_000;

export const withinLimit = (a: Amount): Amount =>
  a.ok && a.value > MOST ? { ok: false, reason: 'That’s too much. Check the number.' } : a;
