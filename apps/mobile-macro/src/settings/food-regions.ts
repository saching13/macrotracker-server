import { FOOD_REGIONS, FOOD_REGIONS_KEY, foodRegionName, foodRegions } from '@macrotracker/shared';
import { useMemo } from 'react';
import { useMeta } from '../data/hooks';

/** The phone's own country, like "US": where online search looks until countries are chosen. */
const phoneRegion = (): string | null =>
  /[-_]([A-Z]{2})(?=[-_]|$)/.exec(new Intl.DateTimeFormat().resolvedOptions().locale)?.[1] ?? null;

/** The countries online search covers; empty means worldwide. Null until the data is open. */
export function useFoodRegions(): string[] | null {
  const saved = useMeta(FOOD_REGIONS_KEY);
  return useMemo(() => (saved === null ? null : foodRegions(saved, null, phoneRegion())), [saved]);
}

export const regionsText = (codes: readonly string[]) =>
  codes.length === 0 ? 'Worldwide' : codes.map(foodRegionName).join(', ');

/** The countries to offer: the list, with any chosen elsewhere (or the phone's own) that isn't in it first. */
export function offered(codes: readonly string[]): { code: string; name: string }[] {
  const known = [...FOOD_REGIONS].sort((a, b) => a.name.localeCompare(b.name));
  const others = codes.filter((c) => !known.some((r) => r.code === c));
  return [...others.map((code) => ({ code, name: foodRegionName(code) })), ...known];
}
