import { plan } from '@macrotracker/shared';
import { Stack, useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { planRows, type PlanView } from '../data/plan';
import { usePlan, useProgramDraft } from '../data/plan-hooks';
import { useActions, useMacroData } from '../data/provider';
import { messageOf } from '../log/logging';
import { Closable } from '../log/notes';
import { routes, useFlowMode } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { FlowScreen } from '../plan/flow';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { DayList, manualMissing, SharedDay, TypedDay } from './days';
import { choicesIn, draftOf, everyDay, type ProgramDraft, readDay, withDay } from './draft';
import { FirstDo } from './first-do';
import { SyncNoticePage } from '../ui/sync-notice';
import { ProgramReady } from './program-ready';
import { ChoiceStep } from './steps';

const titleOf = (editing: boolean) => (editing ? 'Edit Program' : 'New Program');

/** What the flow opened with. */
interface Start {
  editing: boolean;
  /** The program in use then; null when there's none. */
  program: plan.ProgramRow | null;
}

/** Sets a program, or changes the one in use. */
export function ProgramFlowScreen() {
  const router = useRouter();
  const mode = useFlowMode();
  const view = usePlan();
  // Kept from then on: what changes elsewhere mustn't take the answers away.
  const [start, setStart] = useState<Start | null>(null);
  if (start) return <ProgramFlow start={start} view={view} />;

  const editing = mode === 'edit' && view?.program !== null;
  const before = (what: ReactNode) => (
    <Closable>
      <Stack.Screen options={{ title: titleOf(editing) }} />
      {what}
    </Closable>
  );
  if (view === null) return before(<DataNotice />);
  if (!view.synced) return before(<SyncNoticePage />);
  if (view.profile === null) {
    return before(
      <FirstDo text="Set up your plan first." button="Set Up" onPress={() => router.replace('/setup')} />,
    );
  }
  // A program from before goals were kept has its own pace, so it needs none.
  if (view.goal === null && view.program === null) {
    return before(
      <FirstDo
        text="Set a goal first. Your program follows it."
        button="Set Goal"
        onPress={() => router.replace(routes.goal('new'))}
      />,
    );
  }
  if (view.replay === null) {
    return before(
      <FirstDo
        text="Log your weight first."
        button="Log Weight"
        onPress={() => router.push('/log-weight')}
      />,
    );
  }
  setStart({ editing, program: view.program });
  return null;
}

/** What someone editing a program sees of it. */
const seen = (p: plan.ProgramRow | null) => JSON.stringify([plan.choicesOf(p), plan.customSplit(p)]);

function ProgramFlow({ start, view }: { start: Start; view: PlanView | null }) {
  const router = useRouter();
  const data = useMacroData();
  const { startProgram, editProgram } = useActions();
  const { editing } = start;
  const now = useEnergy();
  // The unit it opened with, or 500 typed as kcal would be saved as kJ when that syncs in.
  const [energy] = useState(now);
  const [draft, setDraft] = useState(() => draftOf(start.program));
  const [index, setIndex] = useState(0);
  /** The day that's open in the last step, 0–6. */
  const [day, setDay] = useState<number | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = plan.programSteps(draft.choices.style, editing);
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const choices = choicesIn(draft, energy);
  const week = useProgramDraft(choices);
  const changed = JSON.stringify(choices) !== JSON.stringify(choicesIn(draftOf(start.program), energy));
  const typed = draft.manual.some((d) => Object.keys(d.typed).length > 0);
  const leave = useUnsavedChanges(!saved && !busy && (changed || typed || (!editing && index > 0)), {
    title: editing ? 'Discard Changes?' : 'Discard This Program?',
    message: editing ? 'Your changes haven’t been saved.' : 'It hasn’t been saved.',
    action: editing ? 'Discard Changes' : 'Discard Program',
  });

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  /** Without asking, and once: a second tap would close what's under it too. */
  const finishUp = () => {
    setBusy(true);
    leave(close);
  };
  const change = (next: Partial<ProgramDraft>) => {
    if (busy) return;
    setError(null);
    setShowErrors(false);
    setDraft((d) => ({ ...d, ...next }));
  };
  const openDay = (next: number | null) => {
    setShowErrors(false);
    setDay(next);
  };

  const save = async () => {
    if (editing && !changed) return finishUp();
    setBusy(true);
    setError(null);
    try {
      // Read now, in the same turn as the write: the screen may not have followed a sync yet.
      const current = data && plan.activeProgram(planRows(data).programs);
      const replaced = editing
        ? current?.id !== start.program?.id || seen(current) !== seen(start.program)
        : choices.diet === 'custom' && seen(current) !== seen(start.program);
      if (data && replaced) {
        throw new Error(
          'Your program was changed on another device. Close this and open it again to start from the latest.',
        );
      }
      await (editing ? editProgram : startProgram)(choices);
      setSaved(true);
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
  };

  const title = titleOf(editing);
  const where = { title, step: index + 1, steps: steps.length, onClose: close };
  if (saved) {
    return (
      <FlowScreen {...where} onClose={finishUp} onBack={null} button="Done" onButton={finishUp} busy={busy}>
        <ProgramReady manual={choices.style === 'manual'} />
      </FlowScreen>
    );
  }

  if (step === 'days' && day !== null) {
    const typedDay = draft.manual[day]!;
    const finish = (use: () => void) => {
      if (choices.style === 'manual' && readDay(typedDay, energy).targets === null) setShowErrors(true);
      else use();
    };
    return (
      <FlowScreen
        {...where}
        onBack={() => openDay(null)}
        button="Done"
        onButton={() => finish(() => openDay(null))}
      >
        {choices.style === 'manual' ? (
          <TypedDay
            index={day}
            day={typedDay}
            energy={energy}
            showErrors={showErrors}
            onChange={(d) => change({ manual: draft.manual.map((old, i) => (i === day ? d : old)) })}
            onEveryDay={() =>
              finish(() => {
                change({ manual: everyDay(draft.manual, readDay(typedDay, energy).targets!) });
                openDay(null);
              })
            }
          />
        ) : (
          <SharedDay
            index={day}
            day={choices.days?.[day] ?? null}
            targets={week?.[day] ?? null}
            onChange={(d) =>
              change({ choices: { ...draft.choices, days: withDay(choices.days, week, day, d) } })
            }
          />
        )}
      </FlowScreen>
    );
  }

  return (
    <FlowScreen
      {...where}
      onBack={
        index === 0
          ? null
          : () => {
              setError(null);
              setIndex(index - 1);
            }
      }
      button={!last ? 'Next' : editing ? 'Save' : 'Start Program'}
      onButton={() => (last ? void save() : setIndex(index + 1))}
      disabled={!plan.stepReady(step, choices)}
      busy={busy}
      error={error}
    >
      {step !== 'days' ? (
        <ChoiceStep
          step={step}
          choices={draft.choices}
          onChange={(c) => change({ choices: c })}
          from={start.program}
          sex={view?.profile?.sex ?? null}
          trendKg={view?.replay?.estimate.trendWeightKg ?? null}
        />
      ) : choices.style === 'manual' ? (
        <DayList
          title="What are your targets?"
          detail="Set all seven days."
          days={choices.days!.map((d) => d.fixed)}
          missing={(i) => manualMissing(draft.manual[i]!)}
          onOpen={openDay}
        />
      ) : (
        <DayList
          title="How should each day look?"
          detail="The week’s total stays the same: when one day gets more, the others get less. This style has no calorie floor or fat minimum."
          days={week ?? Array<null>(7).fill(null)}
          missing={() => 'No target'}
          onOpen={openDay}
        />
      )}
    </FlowScreen>
  );
}
