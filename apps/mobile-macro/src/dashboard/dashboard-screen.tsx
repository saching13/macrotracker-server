import { ListRow, Page, Section } from '@macrotracker/native-ui';
import { addDays } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useDiaryDay, useDiaryWeek, useProfile } from '../data/hooks';
import { usePlan, useWeights } from '../data/plan-hooks';
import { DayTotals } from '../diary/day-totals';
import { TargetsRow } from '../diary/targets-row';
import { routes } from '../navigation/routes';
import { SettingsButton } from '../navigation/settings-button';
import { DataNotice } from '../ui/data-notice';
import { useToday } from '../ui/today';
import { LastSeven } from './last-seven';
import { ThisWeek } from './this-week';
import { Trends } from './trends';
import { lastSeven } from './week';

/** Today, this week, the trends and the last seven days, under a check-in that's due. */
export function DashboardScreen() {
  const today = useToday();
  const day = useDiaryDay(today);
  const week = useDiaryWeek(today);
  // The last seven days are in this calendar week and the one before.
  const before = useDiaryWeek(addDays(today, -7));
  const weights = useWeights();
  const plan = usePlan();
  const unit = useProfile()?.unit_energy ?? 'kcal';
  const router = useRouter();
  if (!day || !week || !before || !weights || !plan) {
    return (
      <>
        <SettingsButton />
        <DataNotice />
      </>
    );
  }
  const foods = day.entries.length;
  const logged = new Set([...before, ...week].filter((d) => d.entries > 0).map((d) => d.date));
  const weighed = new Set(weights.map((w) => w.local_date));
  return (
    <>
      <SettingsButton />
      <Page>
        {plan.checkIn?.isDue ? (
          <Section>
            <ListRow
              title="Weekly Check-In"
              subtitle="Your new targets are ready to review"
              // `navigate`, not `push`: a double tap opens one.
              onPress={() => router.navigate('/check-in')}
            />
          </Section>
        ) : null}
        <Section title="Today">
          <DayTotals day={day} unit={unit} canSwitch />
          {day.targets ? null : <TargetsRow />}
          <ListRow
            title="Diary"
            value={foods === 0 ? 'Nothing logged' : foods === 1 ? '1 food' : `${foods} foods`}
            onPress={() => router.navigate('/diary')}
          />
          <ListRow title="Log Food" tone="tint" onPress={() => router.navigate(routes.logFood())} />
        </Section>
        <ThisWeek week={week} today={today} />
        <Trends plan={plan} today={today} />
        <LastSeven days={lastSeven(today, logged, weighed)} />
      </Page>
    </>
  );
}
