import { AppText, ListRow, Page, Section } from '@macrotracker/native-ui';
import { plan } from '@macrotracker/shared';
import { Stack, useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { StyleSheet } from 'react-native';
import { SyncNotice } from '../ui/sync-notice';
import type { PlanView } from '../data/plan';
import { usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { messageOf } from '../log/logging';
import { Closable } from '../log/notes';
import { routes, useFlowMode } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { FlowScreen } from '../plan/flow';
import { DataNotice } from '../ui/data-notice';
import { useToday } from '../ui/today';
import { useWeightUnit } from '../ui/weight';
import { DoneStep, type Now, PaceStep, SummaryStep, TargetStep, TypeStep } from './steps';
import { offeredKg, targetError, toTenths } from './target';

/** Sets a new goal, or changes the current one's target and pace. */
export function GoalFlowScreen() {
  const mode = useFlowMode();
  const title = mode === 'edit' ? 'Edit Goal' : 'New Goal';
  const view = usePlan();
  const router = useRouter();
  const today = useToday();
  if (view === null) return <Notice title={title} body={<DataNotice />} />;
  if (!view.synced) {
    return (
      <Notice title={title}>
        <SyncNotice />
      </Notice>
    );
  }
  if (view.profile === null) {
    return (
      <Notice title={title}>
        <ListRow
          title="Set Up Your Plan"
          subtitle="A goal starts from your profile and weight"
          onPress={() => router.navigate('/setup')}
        />
      </Notice>
    );
  }
  if (view.replay === null) {
    return (
      <Notice title={title}>
        <ListRow title="Log your weight first" subtitle="A goal starts from your trend weight" />
        <ListRow title="Log Weight" tone="tint" onPress={() => router.navigate('/log-weight')} />
      </Notice>
    );
  }
  const { trendWeightKg, expenditureKcal } = view.replay.estimate;
  const now = { trendKg: trendWeightKg, expenditureKcal, today };
  return mode === 'edit' ? (
    <EditGoal title={title} goal={view.goal} now={now} />
  ) : (
    <Flow title={title} stored={null} now={now} program={view.program} />
  );
}

/** In place of the flow. */
function Notice({ title, body, children }: { title: string; body?: ReactNode; children?: ReactNode }) {
  return (
    <Closable>
      <Stack.Screen options={{ title }} />
      {body ?? (
        <Page>
          <Section>{children}</Section>
        </Page>
      )}
    </Closable>
  );
}

/** The flow for the goal this was opened on, for as long as it's the current one: `editGoal` changes whichever is. */
function EditGoal({ title, goal, now }: { title: string; goal: plan.GoalRow | null; now: Now }) {
  const router = useRouter();
  const [id] = useState(goal?.id ?? null);
  if (goal !== null && goal.id === id) return <Flow title={title} stored={goal} now={now} program={null} />;
  return (
    <Notice title={title}>
      <AppText accessibilityRole="alert" style={styles.text}>
        {id === null
          ? 'You don’t have a goal yet.'
          : 'This is no longer your current goal. It was changed on another device.'}
      </AppText>
      {goal === null ? (
        <ListRow title="New Goal" tone="tint" onPress={() => router.replace(routes.goal('new'))} />
      ) : null}
    </Notice>
  );
}

type Step = 'type' | 'target' | 'pace' | 'summary' | 'done';

const goalType = (goal: plan.GoalRow): plan.GoalType =>
  goal.goal_type === 'lose' || goal.goal_type === 'gain' ? goal.goal_type : 'maintain';

function Flow({
  title,
  stored,
  now,
  program,
}: {
  title: string;
  /** The goal being edited; null for a new one. */
  stored: plan.GoalRow | null;
  now: Now;
  program: PlanView['program'];
}) {
  const router = useRouter();
  const { startGoal, editGoal } = useActions();
  const w = useWeightUnit();
  const { trendKg } = now;

  // Only what was chosen here. The rest follows the stored goal, or what's offered.
  const [chosenType, setType] = useState<plan.GoalType | null>(null);
  const [chosenKg, setTarget] = useState<number | null>(null);
  const [chosenPace, setPace] = useState<number | null>(null);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const type = stored ? goalType(stored) : chosenType;
  const steps: Step[] = [
    ...(stored ? [] : (['type'] as const)),
    'target',
    ...(type === 'maintain' ? [] : (['pace'] as const)),
    'summary',
    ...(stored ? [] : (['done'] as const)),
  ];
  const step = steps[at]!;
  const targetKg = chosenKg ?? stored?.target_weight_kg ?? offeredKg(type ?? 'lose', trendKg, w.unit);
  // One stored without a target stays so until one is chosen; the wheels only offer one.
  const goalKg = chosenKg ?? (stored ? stored.target_weight_kg : targetKg);
  const storedPace = stored ? plan.weeklyKg(stored, trendKg) / trendKg : null;
  const pace = chosenPace ?? storedPace ?? plan.DEFAULT_PACE;
  const rateKg = type === 'maintain' ? 0 : pace * trendKg;
  const targetProblem = type && targetError(type, targetKg, trendKg, w);

  const changed = chosenType !== null || chosenKg !== null || chosenPace !== null;
  const leave = useUnsavedChanges(changed && !busy && step !== 'done');
  const close = () => (router.canGoBack() ? router.back() : router.replace('/strategy'));
  const go = (by: 1 | -1) => {
    setError(null);
    setAt(at + by);
  };

  const save = async () => {
    if (stored && !changed) return close();
    setBusy(true);
    setError(null);
    try {
      if (stored) {
        await editGoal({
          ...(chosenKg === null ? {} : { targetKg: chosenKg }),
          ...(chosenPace === null ? {} : { rateKg }),
        });
        leave(close);
        return;
      }
      await startGoal({ type: type!, targetKg, rateKg });
      setAt(steps.indexOf('done'));
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
  };

  const flow = {
    title,
    step: at + 1,
    steps: steps.length,
    onBack: at === 0 ? null : () => go(-1),
    onClose: close,
    button: 'Next',
    onButton: () => go(1),
    busy,
    error,
  };
  switch (step) {
    case 'type':
      return (
        <FlowScreen {...flow} disabled={type === null}>
          <TypeStep
            type={type}
            onChange={(to) => {
              setType(to);
              setTarget(null);
              setPace(null); // the limits differ
            }}
          />
        </FlowScreen>
      );
    case 'target':
      return (
        <FlowScreen
          {...flow}
          // A stored target that's been reached, or is out of the wheels' limits, may stay.
          disabled={targetProblem !== null && (chosenKg !== null || stored?.target_weight_kg == null)}
          onButton={() => {
            // Going on accepts what's offered, which would otherwise move with the trend.
            if (stored?.target_weight_kg == null) setTarget(targetKg);
            go(1);
          }}
          secondary={
            stored && stored.target_weight_kg === null
              ? {
                  title: 'Continue Without a Target',
                  onPress: () => {
                    setTarget(null);
                    go(1);
                  },
                }
              : undefined
          }
        >
          <TargetStep
            type={type!}
            targetKg={targetKg}
            error={targetProblem}
            editing={stored !== null}
            now={now}
            onChange={(kg) => {
              // Back at what the wheels showed for the stored target: nothing changed.
              const was = stored?.target_weight_kg ?? null;
              setTarget(was !== null && toTenths(was, w.unit) === toTenths(kg, w.unit) ? null : kg);
            }}
          />
        </FlowScreen>
      );
    case 'pace':
      return (
        <FlowScreen {...flow}>
          <PaceStep
            type={type === 'gain' ? 'gain' : 'lose'}
            pace={pace}
            moved={chosenPace !== null}
            trendKg={trendKg}
            onChange={(to) => setPace(storedPace !== null && Math.abs(to - storedPace) < 1e-9 ? null : to)}
          />
        </FlowScreen>
      );
    case 'summary':
      return (
        <FlowScreen {...flow} button={stored ? 'Save' : 'Set Goal'} onButton={() => void save()}>
          <SummaryStep choice={{ type: type!, targetKg: goalKg, rateKg }} now={now} />
        </FlowScreen>
      );
    case 'done':
      return (
        <FlowScreen
          {...flow}
          onBack={null}
          button="Set New Program"
          onButton={() => router.replace(routes.program('new'))}
          secondary={program ? { title: 'Done', onPress: close } : undefined}
        >
          <DoneStep hasProgram={program !== null} />
        </FlowScreen>
      );
  }
}

const styles = StyleSheet.create({ text: { padding: 16 } });
