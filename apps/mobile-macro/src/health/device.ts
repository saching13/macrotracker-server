import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { type HealthModule, healthModule } from '../../modules/health';

/*
 * Apple Health or Health Connect: the only file that uses the native module.
 * An iPhone build without the Health entitlement (app.config.ts, MT_HEALTH)
 * never loads it.
 */

export type HealthState =
  | 'available'
  /** Android: Health Connect has to be installed or updated first. */
  | 'install'
  /** Not on this phone, or not in this build. */
  | 'none';

interface OfRow {
  /** Which record it is, for ever: saving under it replaces the one before. */
  key: string;
  /** When it was (ISO). */
  at: string;
}
export interface WeightRecord extends OfRow {
  kind: 'weight';
  kg: number;
}
export interface MealRecord extends OfRow {
  kind: 'meal';
  meal: string;
  name: string | null;
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
}
export type HealthRecord = WeightRecord | MealRecord;

export interface HealthWeight {
  id: string;
  at: string;
  kg: number;
  /** The app that wrote it. */
  source: string;
}

/** `denied`: the person hasn't allowed it. */
export class HealthError extends Error {
  constructor(readonly code: 'denied' | 'failed') {
    super(code);
  }
}

export interface HealthDevice {
  state: () => Promise<HealthState>;
  /** Shows the system's page if it still has something to ask. iOS never says what was answered. */
  ask: (p: { readWeight: boolean; writeWeight: boolean; writeMeals: boolean }) => Promise<void>;
  /** Weigh-ins between two times (ISO), other apps' and this one's. */
  weights: (from: string, to: string) => Promise<HealthWeight[]>;
  /** Saves it in place of the one with its key, if there is one. Rejects with a HealthError. */
  save: (r: HealthRecord) => Promise<void>;
  /** Only ever this app's own; fine when it's gone. Rejects with a HealthError. */
  remove: (kind: 'weight' | 'meal', key: string) => Promise<void>;
}

/** What it's called here. */
export const HEALTH = Platform.OS === 'ios' ? 'Apple Health' : 'Health Connect';
/** iOS gives Health only to an app installed from a Mac. */
export const NEEDS_MAC = Platform.OS === 'ios';
/** How far back other apps' weigh-ins can be read. Health Connect gives 30 days from before it was allowed, and may refuse to read further. */
export const READ_DAYS = Platform.OS === 'ios' ? 90 : 29;
/** Where the person allows it later. */
export const WHERE =
  Platform.OS === 'ios'
    ? 'In the Health app, tap your profile picture, then Apps › MacroTracker, and turn on everything.'
    : 'In Health Connect, open App Permissions › MacroTracker, and allow everything.';

const allowed = () => Platform.OS === 'android' || Constants.expoConfig?.extra?.health === true;

function native(): HealthModule {
  const module = allowed() ? healthModule() : null;
  if (!module) throw new HealthError('failed');
  return module;
}

async function call<R>(run: (m: HealthModule) => Promise<R>): Promise<R> {
  try {
    return await run(native());
  } catch (e) {
    throw new HealthError((e as { code?: unknown }).code === 'ERR_DENIED' ? 'denied' : 'failed');
  }
}

export const healthDevice: HealthDevice = {
  async state() {
    const module = allowed() ? healthModule() : null;
    return module ? module.state() : 'none';
  },
  ask: (p) => call((m) => m.ask(p.readWeight, p.writeWeight, p.writeMeals)),
  async weights(from, to) {
    const found = await call((m) => m.weights(Date.parse(from), Date.parse(to)));
    return found.map((w) => ({ ...w, at: new Date(w.at).toISOString() }));
  },
  save: (r) =>
    call((m) =>
      r.kind === 'weight'
        ? m.saveWeight(r.key, Date.parse(r.at), r.kg)
        : m.saveMeal(r.key, Date.parse(r.at), {
            meal: r.meal,
            name: r.name,
            kcal: r.kcal,
            protein: r.protein_g,
            carbs: r.carb_g,
            fat: r.fat_g,
          }),
    ),
  remove: (kind, key) => call((m) => m.remove(kind, key)),
};
