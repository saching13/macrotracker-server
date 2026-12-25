import { type CompareDays, shortDate } from '@macrotracker/mobile-photos';
import { ListRow, Section } from '@macrotracker/native-ui';
import { body } from '@macrotracker/shared';
import type { PlanView } from '../../data/plan';
import { changeText, shownAs, spanOf } from '../changes';
import type { BodyNumbers } from './use-body-numbers';

/** The weight trend and each measurement shown, by both days, with the difference. */
export function ChangesSection({
  days,
  today,
  numbers: { plan, metrics, trend, w },
}: {
  days: CompareDays;
  today: string;
  numbers: BodyNumbers;
}) {
  if (!plan || !metrics) return null;
  const day = (date: string) => shortDate(date, today);
  return (
    <Section
      title="Changes"
      footer={`${day(days.before)} to ${day(days.after)}. The date after each value is the day it’s from.`}
    >
      <ListRow
        title="Weight Trend"
        {...(plan.replay ? changeText(spanOf(trend, days), w, day) : { subtitle: whyNoTrend(plan) })}
      />
      {metrics.visible.map((key) => {
        const metric = body.metricByKey(key)!;
        return (
          <ListRow
            key={key}
            title={metric.label}
            {...changeText(spanOf(metrics.series[key] ?? [], days), shownAs(metric.kind, w), day)}
          />
        );
      })}
    </Section>
  );
}

const whyNoTrend = ({ synced, profile }: PlanView): string =>
  !synced
    ? 'Appears once your whole account is on this phone'
    : profile === null
      ? 'Set up your plan to see it'
      : 'No weigh-ins yet';
