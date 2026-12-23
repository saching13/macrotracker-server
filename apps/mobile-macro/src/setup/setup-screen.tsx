import {
  AppText,
  ErrorText,
  FieldRow,
  ListRow,
  notify,
  Page,
  Section,
  SliderRow,
  useAppTheme,
} from '@macrotracker/native-ui';
import { plan, units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { SyncNoticePage } from '../ui/sync-notice';
import { usePlan, useWeights } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { messageOf } from '../log/logging';
import { Closable } from '../log/notes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { FlowScreen, Question } from '../plan/flow';
import { OptionList } from '../plan/options';
import { useSession } from '../session';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { fieldText, formatNumber } from '../ui/format';
import { useToday } from '../ui/today';
import { weightIn, type WeightUnit } from '../ui/weight';
import { AGE_TEXT, BirthDateRow } from './birth-date-row';
import { ACTIVITIES, ENERGY_UNITS, GOALS, MASS_UNITS, paces, SETUP_DIETS, SEXES } from './choices';
import { HeightWheels } from './height-wheels';

/** Where the height wheels start: what they show is the answer, so it needs no turn. */
const FIRST_HEIGHT_CM = 170;

/** First-time setup: one question a screen, then the profile, goal, program and targets in one write. */
export function SetupScreen() {
  const view = usePlan();
  const weights = useWeights();
  if (!view || !weights) {
    return (
      <Closable>
        <DataNotice />
      </Closable>
    );
  }
  if (!view.synced) {
    return (
      <Closable>
        <SyncNoticePage />
      </Closable>
    );
  }
  return <Setup hasProfile={view.profile !== null} latestKg={weights[0]?.weight_kg ?? null} />;
}

const newDraft = (): plan.SetupDraft => ({
  ...plan.newDraft(new Intl.DateTimeFormat().resolvedOptions().locale),
  heightCm: FIRST_HEIGHT_CM,
});

/** Every step there is, for finding the one after a step that's no longer asked. */
const ORDER = plan.setupSteps({ ...plan.newDraft(''), goal: 'lose', diet: 'custom' }, false);

/** The limits as the person's unit has them: "Enter a weight between 44.1 and 1,102.3 lb." */
function weightRange({ unit }: WeightUnit): string {
  const limit = (kg: number) => formatNumber(units.kgToDisplay(kg, unit), 1);
  return `Enter a weight between ${limit(plan.WEIGHT_KG.min)} and ${limit(plan.WEIGHT_KG.max)} ${unit}.`;
}

function Setup({ hasProfile, latestKg }: { hasProfile: boolean; latestKg: number | null }) {
  const router = useRouter();
  const today = useToday();
  const { userId } = useSession();
  const { setUp, skipSetup } = useActions();
  const [hadProfile] = useState(hasProfile);
  const [first] = useState(newDraft);
  const [d, setDraft] = useState(first);
  // As typed, and in which unit: the draft has the same weight in kg.
  const [typed, setTyped] = useState<{ text: string; unit: string } | null>(null);
  const [at, setAt] = useState<plan.SetupStep>('welcome');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const leave = useUnsavedChanges(!hadProfile && !busy && (d !== first || typed !== null), {
    title: 'Leave Setup?',
    message: 'Your answers won’t be kept.',
    action: 'Leave Setup',
  });

  const steps = plan.setupSteps(d, latestKg !== null);
  // A weigh-in from another device takes its question away: go on from there.
  const step = steps.find((s) => ORDER.indexOf(s) >= ORDER.indexOf(at)) ?? steps.at(-1)!;
  const n = steps.indexOf(step);
  const last = n === steps.length - 1;
  const w = weightIn(d.unitMass);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const go = (to: plan.SetupStep) => {
    setError(null);
    setAt(to);
  };
  const set = (change: Partial<plan.SetupDraft>) => {
    setError(null);
    setDraft((now) => ({ ...now, ...change }));
  };

  // Set up on another device meanwhile. This phone's own save also makes a profile, and closes by itself.
  const arrived = hasProfile && !hadProfile && !busy;
  useEffect(() => {
    if (!arrived || saving.current) return;
    saving.current = true;
    notify('This account was set up on another device.');
    leave(close);
  }, [arrived]);

  /** Runs one save at a time, and leaves the screen when it worked. */
  const save = async (write: () => Promise<void>, then: () => void) => {
    // A second tap can come before the first one's change is drawn.
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await write();
      leave(then);
    } catch (e) {
      saving.current = false;
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const toDashboard = () => {
    if (router.canDismiss()) router.dismissAll();
    router.navigate('/');
  };
  const next = () => {
    if (!plan.setupReady(step, d, today)) {
      setError(step === 'weight' ? weightRange(w) : AGE_TEXT);
      return;
    }
    if (!last) {
      go(steps[n + 1]!);
      return;
    }
    // The only weigh-in may have been deleted elsewhere since: then it's asked after all.
    const open = steps.find((s) => !plan.setupReady(s, d, today));
    if (open) go(open);
    else void save(() => setUp(d), toDashboard);
  };

  const read = typed === null ? null : weightIn(typed.unit).parse(typed.text);
  const tooFast =
    step === 'pace' && plan.aggressive({ ...d, weightKg: latestKg ?? d.weightKg })
      ? `That’s over 1% of your body weight a week: ${d.goal === 'gain' ? 'more of it is likely to be fat.' : 'hard to keep up, and more likely to cost muscle.'}`
      : null;
  useAnnounce(tooFast);

  if (hadProfile) {
    return (
      <Closable>
        <Page>
          <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
            Your plan is already set up.
          </AppText>
        </Page>
      </Closable>
    );
  }

  const questions: Record<plan.SetupStep, () => ReactNode> = {
    welcome: () => (
      <Question
        title="Set up your daily targets"
        detail="A few questions give you calories and macros for each day. Your weigh-ins and your diary then keep them right for you. If you used the old MacroTracker app, skip this and choose Move From the Old App in Settings."
      >
        {null}
      </Question>
    ),
    units: () => (
      <Question title="Which units do you use?" detail="You can change them in Settings.">
        <OptionList
          name="Weight and Size"
          options={MASS_UNITS}
          value={d.unitMass}
          onChange={(unitMass) => set({ unitMass })}
        />
        <OptionList
          name="Energy"
          options={ENERGY_UNITS}
          value={d.unitEnergy}
          onChange={(unitEnergy) => set({ unitEnergy })}
        />
      </Question>
    ),
    sex: () => (
      <Question
        title="What’s your sex?"
        detail="It’s part of your starting estimate. Other uses the average of the two formulas."
      >
        <OptionList name="Sex" options={SEXES} value={d.sex} onChange={(sex) => set({ sex })} />
      </Question>
    ),
    'birth-date': () => (
      <Question title="When were you born?" detail="Your age is part of your starting estimate.">
        <Section>
          <BirthDateRow
            wheels
            date={d.birthDate}
            today={today}
            onChange={(birthDate) => set({ birthDate })}
          />
        </Section>
        <ErrorText>{d.birthDate !== null && !plan.setupReady(step, d, today) ? AGE_TEXT : null}</ErrorText>
      </Question>
    ),
    height: () => (
      <Question title="How tall are you?">
        <Section>
          <HeightWheels
            cm={d.heightCm ?? FIRST_HEIGHT_CM}
            unitMass={d.unitMass}
            onChange={(heightCm) => set({ heightCm })}
          />
        </Section>
      </Question>
    ),
    weight: () => (
      <Question title="What do you weigh?" detail="It’s saved as today’s weigh-in.">
        <Section>
          <WeightField
            unit={w.unit}
            text={
              typed?.unit === d.unitMass || d.weightKg === null
                ? (typed?.text ?? '')
                : fieldText(units.kgToDisplay(d.weightKg, d.unitMass))
            }
            onChange={(text) => {
              const amount = w.parse(text);
              setTyped(text === '' ? null : { text, unit: d.unitMass });
              set({ weightKg: amount.ok ? amount.value : null });
            }}
          />
        </Section>
        <ErrorText>{read && !read.ok ? read.reason : null}</ErrorText>
      </Question>
    ),
    activity: () => (
      <Question title="How active are you?" detail="This too is only for your starting estimate.">
        <OptionList
          name="Activity"
          options={ACTIVITIES}
          value={d.activity}
          onChange={(activity) => set({ activity })}
        />
      </Question>
    ),
    goal: () => (
      <Question title="What’s your goal?">
        <OptionList name="Goal" options={GOALS} value={d.goal} onChange={(goal) => set({ goal })} />
      </Question>
    ),
    pace: () => (
      <Question title={d.goal === 'gain' ? 'How fast do you want to gain?' : 'How fast do you want to lose?'}>
        <OptionList
          name="Pace"
          options={paces(plan.SETUP_RATES_KG, w)}
          value={String(d.rateKg)}
          onChange={(rate) => set({ rateKg: Number(rate) })}
        />
        {tooFast ? <AppText style={{ paddingHorizontal: 16 }}>{tooFast}</AppText> : null}
      </Question>
    ),
    diet: () => (
      <Question title="How do you like to eat?" detail="You can change it in Strategy.">
        <OptionList name="Diet" options={SETUP_DIETS} value={d.diet} onChange={(diet) => set({ diet })} />
      </Question>
    ),
    split: () => (
      <Question title="How should your calories be split?" detail="Carbs are what the other two leave.">
        <Section>
          <SliderRow
            testID="split-protein"
            title="Protein"
            value={d.split.protein}
            valueText={`${d.split.protein}%`}
            min={10}
            max={50}
            step={5}
            onChange={(protein) => setDraft((now) => plan.withSplit(now, { protein }))}
          />
          <SliderRow
            testID="split-fat"
            title="Fat"
            value={d.split.fat}
            valueText={`${d.split.fat}%`}
            min={15}
            max={70}
            step={5}
            onChange={(fat) => setDraft((now) => plan.withSplit(now, { fat }))}
          />
          <ListRow title="Carbs" value={`${100 - d.split.protein - d.split.fat}%`} />
        </Section>
      </Question>
    ),
  };

  return (
    <FlowScreen
      title="Set Up Your Plan"
      step={n + 1}
      steps={steps.length}
      onBack={n === 0 ? null : () => go(steps[n - 1]!)}
      onClose={close}
      button={last ? 'Start Tracking' : n === 0 ? 'Get Started' : 'Continue'}
      onButton={next}
      // A weight that's too low or too high may be half typed: that's said after the tap.
      disabled={step === 'weight' ? d.weightKg === null : !plan.setupReady(step, d, today)}
      busy={busy}
      error={error}
      secondary={
        n === 0 && userId !== null
          ? { title: 'Skip for Now', onPress: () => void save(() => skipSetup(userId), close) }
          : undefined
      }
    >
      {questions[step]()}
    </FlowScreen>
  );
}

function WeightField({
  unit,
  text,
  onChange,
}: {
  unit: string;
  text: string;
  onChange: (text: string) => void;
}) {
  const { scheme } = useAppTheme();
  return (
    <FieldRow
      title={`Weight (${unit})`}
      value={text}
      onChangeText={onChange}
      keyboardType="decimal-pad"
      keyboardAppearance={scheme}
      autoFocus
    />
  );
}
