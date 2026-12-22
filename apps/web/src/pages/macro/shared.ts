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

/** Logging changes the day, the dashboard, recent foods and what a check-in would say. */
export function useInvalidateDiary() {
  const qc = useQueryClient();
  return () =>
    Promise.all(['day', 'status', 'recent', 'check-in'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/** A typed number: a decimal comma works ("70,5"), "1,250" is a thousand, and empty isn't zero. */
export function parseNumber(text: string): number {
  const typed = text.trim();
  const t = /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(typed)
    ? typed.replaceAll(',', '')
    : typed.replace(',', '.');
  return t === '' ? NaN : Number(t);
}
