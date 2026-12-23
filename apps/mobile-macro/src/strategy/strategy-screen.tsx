import { ListRow, MenuRow, Page, Section } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useDiaryWeek } from '../data/hooks';
import type { PlanView } from '../data/plan';
import { usePlan } from '../data/plan-hooks';
import type { DiaryWeekDay } from '../data/types';
import { routes } from '../navigation/routes';
import { SettingsButton } from '../navigation/settings-button';
import { WeekTargets } from '../plan/week-targets';
import { programTitle } from '../plan/words';
import { DataNotice } from '../ui/data-notice';
import { fullDate } from '../ui/format';
import { useToday } from '../ui/today';
import { useWeightUnit } from '../ui/weight';
import { CheckInSection } from './check-in-section';
import { ExpenditureRow } from './expenditure-row';
import { GoalSection } from './goal-section';
import { StillSyncing } from './still-syncing';
import { dayOf, windowText } from './words';

/** The plan: the check-in, the goal, the week's targets, the program and the estimate under them. */
export function StrategyScreen() {
  const today = useToday();
  const view = usePlan();
  const week = useDiaryWeek(today);
  return (
    <>
      <SettingsButton />
      {!view || !week ? (
        <DataNotice />
      ) : !view.synced ? (
        <StillSyncing />
      ) : view.profile === null ? (
        <SetUp />
      ) : (
        <Plan view={view} week={week} today={today} />
      )}
    </>
  );
}

function SetUp() {
  const router = useRouter();
  return (
    <Page>
      <Section footer="A few questions, then you have daily calories and macros to follow.">
        <ListRow title="Set Up Your Plan" tone="tint" onPress={() => router.navigate('/setup')} />
      </Section>
    </Page>
  );
}

function Plan({ view, week, today }: { view: PlanView; week: readonly DiaryWeekDay[]; today: string }) {
  const router = useRouter();
  const w = useWeightUnit();
  const { goal, program, replay } = view;
  const began = program && dayOf(program.started_at);
  return (
    <Page>
      {/* With a profile, only a weigh-in can be missing. */}
      {replay ? null : (
        <Section footer="Your estimate and your targets start from your weight.">
          <ListRow title="Log Weight" tone="tint" onPress={() => router.navigate('/log-weight')} />
        </Section>
      )}
      {/* A check-in needs a program and a weight to make new targets from. */}
      <CheckInSection status={program && replay ? view.checkIn : null} dow={view.checkInDow} />
      <GoalSection goal={goal} trendKg={replay?.estimate.trendWeightKg ?? null} today={today} />
      {view.hasTargets ? (
        <Section title="This Week’s Targets">
          <WeekTargets
            days={week.map((d) => d.targets)}
            today={week.findIndex((d) => d.date === today)}
            dates={week.map((d) => d.date)}
          />
        </Section>
      ) : null}
      <Section title="Program">
        {program ? (
          <MenuRow
            testID="program"
            title={programTitle(program)}
            items={[
              {
                key: 'edit',
                title: 'Edit Program',
                icon: 'edit',
                onPress: () => router.navigate(routes.program('edit')),
              },
              {
                key: 'new',
                title: 'New Program',
                icon: 'add',
                onPress: () => router.navigate(routes.program('new')),
              },
            ]}
          />
        ) : (
          <ListRow title="Set a Program" tone="tint" onPress={() => router.navigate(routes.program('new'))} />
        )}
        {began ? <ListRow title="Started" value={fullDate(began)} /> : null}
      </Section>
      <Section title="Estimate" footer={replay ? 'Today’s food counts once the day is over.' : undefined}>
        {replay ? <ExpenditureRow estimate={replay.estimate} /> : null}
        {replay ? <ListRow title="Trend Weight" value={w.format(replay.estimate.trendWeightKg)} /> : null}
        {replay ? <ListRow title="Last 14 Days" value={windowText(replay.state)} /> : null}
        <ListRow title="Partly Logged Days" onPress={() => router.navigate('/partial-days')} />
        <ListRow title="Past Goals" onPress={() => router.navigate('/past-goals')} />
      </Section>
    </Page>
  );
}
