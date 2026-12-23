import { ListRow, Page, Section } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useDiaryDay, useProfile } from '../data/hooks';
import { DayTotals } from '../diary/day-totals';
import { TargetsRow } from '../diary/targets-row';
import { routes } from '../navigation/routes';
import { SettingsButton } from '../navigation/settings-button';
import { DataNotice } from '../ui/data-notice';
import { useToday } from '../ui/today';

/** Today, for now; the rest of the Dashboard is a later part. */
export function DashboardScreen() {
  const day = useDiaryDay(useToday());
  const unit = useProfile()?.unit_energy ?? 'kcal';
  const router = useRouter();
  const foods = day?.entries.length ?? 0;
  return (
    <>
      <SettingsButton />
      {day ? (
        <Page>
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
        </Page>
      ) : (
        <DataNotice />
      )}
    </>
  );
}
