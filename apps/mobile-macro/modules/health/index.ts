import { requireOptionalNativeModule } from 'expo';

/** Times are milliseconds since 1970. A refusal by the person rejects with the code `ERR_DENIED`. */
export interface HealthModule {
  state: () => Promise<'available' | 'install' | 'none'>;
  ask: (readWeight: boolean, writeWeight: boolean, writeMeals: boolean) => Promise<void>;
  weights: (from: number, to: number) => Promise<{ id: string; at: number; kg: number; source: string }[]>;
  saveWeight: (key: string, at: number, kg: number) => Promise<void>;
  saveMeal: (
    key: string,
    at: number,
    meal: { meal: string; name: string | null; kcal: number; protein: number; carbs: number; fat: number },
  ) => Promise<void>;
  remove: (kind: 'weight' | 'meal', key: string) => Promise<void>;
}

/** Loaded when asked for, not before: an iPhone build without the Health entitlement leaves it alone. */
export const healthModule = (): HealthModule | null =>
  requireOptionalNativeModule<HealthModule>('MacroHealth');
