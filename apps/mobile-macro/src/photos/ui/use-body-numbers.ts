import { type CompareDays, type PhotoRow, shortDate } from '@macrotracker/mobile-photos';
import { body } from '@macrotracker/shared';
import { useMemo } from 'react';
import { useMetrics } from '../../data/body-hooks';
import { usePlan } from '../../data/plan-hooks';
import { useToday } from '../../ui/today';
import { useWeightUnit } from '../../ui/weight';
import { pictureLine, shownAs, trendSeries } from '../changes';

/** The weight trend and measurements, as the photo screens say them. */
export function useBodyNumbers() {
  const plan = usePlan();
  const metrics = useMetrics();
  const w = useWeightUnit();
  const today = useToday();
  const replay = plan?.replay ?? null;
  return useMemo(() => {
    const trend = trendSeries(replay);
    const waist = metrics?.series.waist ?? [];
    const length = shownAs('circumference', w);
    return {
      plan,
      metrics,
      w,
      trend,
      /** The trend and the waist by a photo's day: "Trend 80.2 kg · Waist 84.0 cm (Dec 1)". */
      caption({ date }: Pick<PhotoRow, 'date'>): string | null {
        const weight = body.pointOnOrBefore(trend, date);
        const size = body.pointOnOrBefore(waist, date);
        const parts = [
          weight && `Trend ${w.format(weight.value)}`,
          size &&
            `Waist ${length.format(size.value)}${size.date === date ? '' : ` (${shortDate(size.date, today)})`}`,
        ].filter(Boolean);
        return parts.length > 0 ? parts.join(' · ') : null;
      },
      /** What can be added to a shared picture. */
      lines: (days: CompareDays): string[] =>
        [pictureLine('Weight Trend', trend, w, days), pictureLine('Waist', waist, length, days)].filter(
          (l) => l !== null,
        ),
    };
  }, [plan, replay, metrics, w, today]);
}
export type BodyNumbers = ReturnType<typeof useBodyNumbers>;
