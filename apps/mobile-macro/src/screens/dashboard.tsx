import { ListRow, Page, Section } from '@macrotracker/native-ui';
import type { Macros } from '@macrotracker/shared';
import { useDiaryDay } from '../data/hooks';
import { SettingsButton } from '../navigation/settings-button';
import { DataNotice } from '../ui/data-notice';
import { useToday } from '../ui/today';

const ROWS: readonly { key: keyof Macros; title: string; unit: string }[] = [
  { key: 'kcal', title: 'Calories', unit: 'kcal' },
  { key: 'protein_g', title: 'Protein', unit: 'g' },
  { key: 'carb_g', title: 'Carbs', unit: 'g' },
  { key: 'fat_g', title: 'Fat', unit: 'g' },
];

/** Today's totals; the rest of the Dashboard is a later part. */
export function DashboardScreen() {
  const day = useDiaryDay(useToday());
  return (
    <>
      <SettingsButton />
      {day ? (
        <Page>
          <Section title="Today">
            {ROWS.map(({ key, title, unit }) => (
              <ListRow
                key={key}
                title={title}
                value={`${Math.round(day.totals[key])}${
                  day.targets ? ` of ${Math.round(day.targets[key])}` : ''
                } ${unit}`}
              />
            ))}
          </Section>
        </Page>
      ) : (
        <DataNotice />
      )}
    </>
  );
}
