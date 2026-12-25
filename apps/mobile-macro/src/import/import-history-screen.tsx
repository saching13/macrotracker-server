import {
  AppButton,
  AppText,
  ErrorText,
  ListRow,
  Page,
  RowContent,
  Section,
  Segmented,
  SwitchRow,
} from '@macrotracker/native-ui';
import { history, type units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLive } from '../data/hooks';
import { planRows } from '../data/plan';
import { usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { FileError, pickFile } from '../files/pick';
import { HEALTH } from '../health/device';
import { useHealthChoices } from '../health/settings';
import { messageOf } from '../log/logging';
import { ExpenditureRow } from '../strategy/expenditure-row';
import { nextCheckInText } from '../strategy/words';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { useEnergy } from '../ui/energy';
import { dateLabel, wholeNumber } from '../ui/format';
import { SyncNotice } from '../ui/sync-notice';
import { useToday } from '../ui/today';
import { useWeightUnit } from '../ui/weight';
import { MAX_FILE_BYTES, readExport } from './read-export';
import { amounts, datesText, skippedText, SOURCE_NAME } from './words';

/*
 * Settings › Import History: another app's export, what it would add, then
 * what it added. Nothing is written before Import is tapped.
 */

interface Chosen {
  history: history.History;
  /** Null until someone picks one: then it's the person's own. */
  unit: units.UnitMass | null;
  leaveOut: ReadonlySet<string>;
}
interface Added {
  days: number;
  weights: number;
}

/** Reading and importing keep JavaScript busy, so the spinner has to be on the screen before they start. */
const drawn = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

export function ImportHistoryScreen() {
  const view = usePlan();
  const { importHistory } = useActions();
  const [working, setWorking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const busy = useRef(false); // a second tap can come before the first one's change is drawn
  useAnnounce(working);
  useAnnounce(problem);
  if (!view) return <DataNotice />;

  /** One thing at a time. */
  const alone = async (run: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await run();
    } finally {
      busy.current = false;
      setWorking(null);
    }
  };

  const choose = () =>
    alone(async () => {
      try {
        const file = await pickFile({ maxBytes: MAX_FILE_BYTES });
        if (!file) return;
        setProblem(null);
        setChosen(null);
        setAdded(null);
        setWorking('Reading the file…');
        await drawn();
        setChosen({ history: readExport(file), unit: null, leaveOut: new Set() });
      } catch (e) {
        setChosen(null);
        setAdded(null);
        setProblem(e instanceof FileError ? e.message : 'The file couldn’t be read. Choose it again.');
      }
    });

  const add = (plan: history.HistoryPlan, { history: { source }, leaveOut }: Chosen) =>
    alone(async () => {
      setProblem(null);
      setWorking('Adding your history…');
      await drawn();
      try {
        // Only days with a switch on the screen: one can lose it when something syncs in.
        const left = plan.partial.filter((date) => leaveOut.has(date));
        setAdded(await importHistory(plan, SOURCE_NAME[source], left));
        setChosen(null);
      } catch (e) {
        setProblem(messageOf(e));
      }
    });

  if (!view.synced) {
    return (
      <Page>
        <Sources />
        <Section>
          <SyncNotice text="You can import once your whole account is on this phone." />
        </Section>
      </Page>
    );
  }
  if (working) {
    return (
      <Page>
        <Section>
          <View accessible accessibilityLabel={working} accessibilityState={{ busy: true }}>
            <RowContent title={working} accessory={<ActivityIndicator />} />
          </View>
        </Section>
      </Page>
    );
  }
  const chooseButton = (
    <AppButton
      title={chosen || added ? 'Choose Another File' : 'Choose File'}
      kind={chosen || added ? 'tinted' : 'prominent'}
      onPress={() => void choose()}
    />
  );
  return (
    <Page>
      {chosen ? (
        <Found
          chosen={chosen}
          onChange={setChosen}
          problem={problem}
          onImport={(plan) => void add(plan, chosen)}
        />
      ) : (
        <>
          {added ? <Done added={added} /> : <Sources />}
          <ErrorText>{problem}</ErrorText>
        </>
      )}
      {chooseButton}
    </Page>
  );
}

function Sources() {
  const healthOn = useHealthChoices()?.on ?? false;
  return (
    <>
      <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        Bring your daily calories, macros and weigh-ins from another app, so your expenditure starts from your
        own history. Days you already have here stay as they are.
      </AppText>
      <Section
        title="Where to Get the File"
        footer={`The file is read on this phone and isn’t sent anywhere. What you import is added to your account.${
          healthOn ? ` None of it goes to ${HEALTH}.` : ''
        }`}
      >
        <ListRow title="MacroFactor" subtitle="More › Data Management › Export › Granular (.xlsx)" />
        <ListRow title="MyFitnessPal" subtitle="Settings › Export Data (.zip)" />
      </Section>
    </>
  );
}

const HAVE = ['log_entries', 'weight_entries'] as const;
const UNITS = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const;

/** What the file would add, worked out again whenever the diary changes. */
function Found({
  chosen,
  onChange,
  problem,
  onImport,
}: {
  chosen: Chosen;
  onChange: (c: Chosen) => void;
  /** Why it couldn't be added. */
  problem: string | null;
  onImport: (plan: history.HistoryPlan) => void;
}) {
  const today = useToday();
  const weight = useWeightUnit();
  const file = chosen.history;
  const unit = chosen.unit ?? weight.unit;
  const plan = useLive(HAVE, (d) => history.planHistory(file, unit, planRows(d), today), [file, unit, today]);
  const found = plan ? amounts(plan.days.length, plan.weights.length) : null;
  // Not over why it couldn't be added.
  useAnnounce(found === null || problem ? null : found ? `Found ${found} to add.` : 'Nothing new to import.');
  if (!plan) return null;

  const title = `From ${SOURCE_NAME[file.source]}`;
  const skipped = skippedText(plan);
  if (!found) {
    return (
      <Section title={title} footer={skipped || 'There are no logged days or weigh-ins in this file.'}>
        <ListRow title="Nothing New to Import" />
      </Section>
    );
  }
  const latest = plan.weights.at(-1);
  const leaveOut = (date: string, out: boolean) => {
    const dates = new Set(chosen.leaveOut);
    if (out) dates.add(date);
    else dates.delete(date);
    onChange({ ...chosen, leaveOut: dates });
  };
  return (
    <>
      <Section title={title} footer={skipped || undefined}>
        <ListRow title="Dates" value={datesText(plan) ?? undefined} testID="import-dates" />
        <ListRow title="Logged Days" value={wholeNumber(plan.days.length)} />
        <ListRow title="Weigh-Ins" value={wholeNumber(plan.weights.length)} />
        {latest ? <ListRow title="Latest Weight" value={weight.format(latest.kg)} /> : null}
      </Section>
      {file.unit === null && latest ? (
        <Section
          title="The File’s Weights Are In"
          footer="The file doesn’t say. Check the latest weight above."
        >
          <View style={{ padding: 16 }}>
            <Segmented
              name="The File’s Weights Are In"
              options={UNITS}
              value={unit}
              onChange={(u) => onChange({ ...chosen, unit: u })}
            />
          </View>
        </Section>
      ) : null}
      <PartlyLogged plan={plan} leftOut={chosen.leaveOut} onChange={leaveOut} />
      <ErrorText>{problem}</ErrorText>
      <AppButton title="Import" onPress={() => onImport(plan)} />
    </>
  );
}

/** A few years can have hundreds, too many switches to draw at once. */
const SHOWN = 20;

function PartlyLogged({
  plan,
  leftOut,
  onChange,
}: {
  plan: history.HistoryPlan;
  leftOut: ReadonlySet<string>;
  onChange: (date: string, out: boolean) => void;
}) {
  const today = useToday();
  const energy = useEnergy();
  const [all, setAll] = useState(false);
  if (plan.partial.length === 0) return null;
  const kcal = new Map(plan.days.map((d) => [d.date, d.kcal]));
  const newest = [...plan.partial].reverse();
  const shown = all ? newest : newest.slice(0, SHOWN);
  const more = newest.length - shown.length;
  return (
    <Section
      title="Partly Logged Days"
      footer="These days have much less food than the days around them. If one wasn’t fully logged, leave it out of your expenditure. It still shows in the Diary."
    >
      {shown.map((date) => (
        <SwitchRow
          key={date}
          title={`Leave Out ${dateLabel(date, today)}`}
          subtitle={`${energy.format(kcal.get(date) ?? 0)} ${energy.unit} logged`}
          value={leftOut.has(date)}
          onChange={(out) => onChange(date, out)}
        />
      ))}
      {more > 0 ? (
        <ListRow title={`Show ${wholeNumber(more)} More`} tone="tint" onPress={() => setAll(true)} />
      ) : null}
    </Section>
  );
}

function Done({ added: { days, weights } }: { added: Added }) {
  const router = useRouter();
  const view = usePlan();
  const text = amounts(days, weights);
  useAnnounce(text ? `Imported ${text}.` : 'Nothing was added.');
  if (!view) return null;
  if (!text) {
    return (
      <Section footer="Your account got food and weigh-ins for all of these days in the meantime.">
        <ListRow title="Nothing Was Added" />
      </Section>
    );
  }
  const { profile, program, replay, checkIn } = view;
  const canCheckIn = checkIn !== null && (checkIn.isDue || checkIn.canCheckInEarly);
  const next = !profile
    ? 'Set up your plan to get an expenditure and targets from it.'
    : !replay
      ? 'Log your weight to get an expenditure from it.'
      : !program
        ? 'Start a program in Strategy to get targets from it.'
        : program.program_style === 'manual'
          ? 'You entered your targets yourself, so they stay the same.'
          : canCheckIn
            ? 'Check in to use it for your targets.'
            : checkIn
              ? `Your next check-in, ${nextCheckInText(checkIn)}, uses it for your targets.`
              : undefined;
  return (
    <>
      <Section title="Imported" footer={next}>
        <ListRow title="Logged Days" value={wholeNumber(days)} />
        <ListRow title="Weigh-Ins" value={wholeNumber(weights)} />
        {replay ? <ExpenditureRow estimate={replay.estimate} /> : null}
      </Section>
      {canCheckIn ? (
        <AppButton
          title={checkIn.isDue ? 'Check In' : 'Check In Early'}
          onPress={() => router.navigate('/check-in')}
        />
      ) : null}
    </>
  );
}
