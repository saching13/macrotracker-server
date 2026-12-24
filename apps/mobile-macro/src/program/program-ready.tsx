import { ListRow, Section } from '@macrotracker/native-ui';
import { engine } from '@macrotracker/shared';
import { useCurrentWeek, usePlan } from '../data/plan-hooks';
import { Question } from '../plan/flow';
import { WeekTargets } from '../plan/week-targets';
import { useEnergy } from '../ui/energy';
import { useToday } from '../ui/today';

/** After saving: the week that's now in effect, and how it was worked out. */
export function ProgramReady({ manual }: { manual: boolean }) {
  const energy = useEnergy();
  const today = useToday();
  const week = useCurrentWeek() ?? [];
  const expenditure = usePlan()?.replay?.estimate.expenditureKcal;
  const set = week.flatMap((d) => d ?? []);
  const average = set.length > 0 ? set.reduce((sum, d) => sum + d.kcal, 0) / set.length : null;
  const aDay = (kcal: number) => `${energy.format(kcal)} ${energy.unit} a day`;
  return (
    <Question title="Your Program Is Ready">
      <Section title="Your Week">
        <WeekTargets days={week} today={engine.weekdayOf(engine.toDay(today)) - 1} />
      </Section>
      <Section
        title="How It’s Worked Out"
        footer={
          manual
            ? 'You entered these targets. Check-ins don’t change them.'
            : 'We start from the energy you use, then follow your goal and your choices.'
        }
      >
        {expenditure === undefined ? null : (
          <ListRow title="Estimated Expenditure" value={aDay(expenditure)} />
        )}
        {average === null ? null : <ListRow title="Average Target" value={aDay(average)} />}
      </Section>
    </Question>
  );
}
