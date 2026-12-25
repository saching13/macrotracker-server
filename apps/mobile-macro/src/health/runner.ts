import { useSyncExternalStore } from 'react';
import type { MacroData } from '../data/macro-data';
import { healthDevice } from './device';
import { type HealthResult, syncHealth } from './sync';

/* One Health sync at a time in the app, whoever asks for it. */

export interface HealthRun {
  running: boolean;
  /** Of the last sync, until the next one ends. */
  result: HealthResult | null;
  /** It broke off for a reason nobody foresaw. */
  broken: boolean;
}

let state: HealthRun = { running: false, result: null, broken: false };
const listeners = new Set<() => void>();
const set = (next: Partial<HealthRun>) => {
  state = { ...state, ...next };
  for (const fn of [...listeners]) fn();
};

/** Whose data is whole and on this phone; null while it isn't, or nobody is signed in. */
let whose: { data: MacroData; accountId: string } | null = null;
let shownFor: string | null = null;
let current: Promise<void> | null = null;
let again = false;

export const health = {
  /** The keeper says so (health-keeper.tsx). A sync under way stops before its next step when it changes. */
  allow(now: typeof whose): void {
    whose = now;
    if (!now || now.accountId === shownFor) return;
    shownFor = now.accountId;
    set({ result: null, broken: false });
  },
  /** Syncs now, or once more after the one under way. */
  sync(): Promise<void> {
    again = true;
    return (current ??= run().finally(() => (current = null)));
  },
};

async function run(): Promise<void> {
  while (again) {
    again = false;
    const mine = whose;
    if (!mine) return;
    set({ running: true });
    try {
      const result = await syncHealth({
        ...mine,
        device: healthDevice,
        goOn: () => whose?.data === mine.data && whose.accountId === mine.accountId,
      });
      if (result) set({ result, broken: false });
    } catch (e) {
      console.warn('health:', e instanceof Error ? e.name : 'failed');
      set({ broken: true });
    } finally {
      set({ running: false });
    }
  }
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const useHealthRun = (): HealthRun => useSyncExternalStore(subscribe, () => state);
