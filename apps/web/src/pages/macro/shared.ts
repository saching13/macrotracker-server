import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '../../api/client';
import { energyLabel, formatEnergyNumber } from '../../format';

export function useProfile() {
  const q = useQuery({ queryKey: ['profile'], queryFn: () => unwrap(api.GET('/macro/v1/profile')) });
  return q.data?.profile ?? null;
}

export const useEnergyUnit = () => useProfile()?.unit_energy ?? 'kcal';

/** "420 kcal", in the account's unit. */
export const energyText = (kcal: number, unit: string) =>
  `${formatEnergyNumber(kcal, unit)} ${energyLabel(unit)}`;

/** Logging changes the day, the dashboard and recent foods. */
export function useInvalidateDiary() {
  const qc = useQueryClient();
  return () => Promise.all(['day', 'status', 'recent'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** A typed number: a decimal comma works, and empty isn't zero. */
export function parseNumber(text: string): number {
  const t = text.trim().replace(',', '.');
  return t === '' ? NaN : Number(t);
}
