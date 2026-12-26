import {
  AppButton,
  AppText,
  ErrorText,
  Icon,
  ListRow,
  Page,
  RowContent,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import type { Directory } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, View } from 'react-native';
import type { PhotoPose } from '@macrotracker/shared';
import { type Photos, usePhotos } from '@macrotracker/mobile-photos';
import { useMacroData } from '../data/provider';
import { ignoreImports } from '../health/ignored';
import { useSession } from '../session';
import { useLocalData } from '../sync/provider';
import { useFinishedSync } from '../sync/use-finished-sync';
import { DataNotice } from '../ui/data-notice';
import { checkAgainstAccount, type Checked, checkSameAccount } from './check';
import { type Kind, KINDS } from './compare';
import { LastSteps } from './last-steps';
import { type OldApp, readOldApp, type PhoneOnly } from './old-app';
import { canReadOldApp, pickOldFolder, readOldCopy } from './old-files';
import { copyPhoneOnly, type CopyPlan, planCopy } from './phone-only';
import { copyPoses, planPhotos } from './photos';
import { type FoundPhotos, PhotosSection } from './photos-section';
import { MoveProblem, syncProblem } from './problem';
import { useSyncedPhotos } from './use-synced-photos';
import { count, countOf, list } from './words';

/*
 * Settings › Move From the Old App. The person picks the old app's folder;
 * its database is copied, read and deleted again in one go (old-files.ts).
 * What it holds is compared with the account, then what never syncs can be
 * copied here: stars and Indian recipes, then the photos (photos-section.tsx),
 * then its reminders (last-steps.tsx).
 */

type Step = 'copying' | 'syncing' | 'checking';
const STEPS: Record<Step, string> = {
  copying: 'Reading the old app’s data…',
  syncing: 'Syncing your account…',
  checking: 'Comparing…',
};

interface Result {
  checked: Checked;
  phoneOnly: PhoneOnly;
  plan: CopyPlan;
  photos: FoundPhotos;
  poses: readonly PhotoPose[] | null;
  old: Pick<OldApp, 'reminders' | 'health'>;
}

export function MoveScreen() {
  if (!canReadOldApp) return <NotOffered />;
  return <Move />;
}

function NotOffered() {
  return (
    <Page>
      <Section
        title="Only on iPhone"
        footer="Your diary, foods, recipes, goals and weights come from your account, so they’re here already. Stars on USDA foods and the Indian recipes don’t sync: star those foods again here. Progress photos don’t sync either: keep the old app, which has the only copy."
      >
        <ListRow title="Android keeps every app’s files private, so this app can’t read the old app’s data." />
      </Section>
    </Page>
  );
}

function Move() {
  const data = useMacroData();
  const { store } = useLocalData();
  const { userId, email, serverUrl } = useSession();
  const finishSync = useFinishedSync(syncProblem);
  const syncPhotos = useSyncedPhotos();
  const photos = usePhotos();
  const latestPhotos = useRef<Photos | null>(null);
  useEffect(() => void (latestPhotos.current = photos), [photos]);
  const [copyingPhotos, setCopyingPhotos] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const [problem, setProblem] = useState<{ title: string; message: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState<CopyPlan | null>(null);
  const open = useRef(true);
  const choosing = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);

  if (!data || !store) return <DataNotice />;

  const fail = (e: unknown) => {
    if (!open.current) return;
    if (!(e instanceof MoveProblem)) console.warn('move:', e instanceof Error ? e.message : e);
    const p =
      e instanceof MoveProblem
        ? { title: e.title, message: e.message }
        : { title: 'Something Went Wrong', message: 'Nothing was changed in the old app. Try again.' };
    setProblem(p);
    AccessibilityInfo.announceForAccessibility(`${p.title}. ${p.message}`);
  };

  /** What there is to copy; a problem with the photos doesn't stop the rest. */
  const findPhotos = async (
    folder: Directory,
    old: OldApp,
    synced: () => Promise<void>,
  ): Promise<FoundPhotos> => {
    try {
      if (old.photos.length > 0) await synced();
      const into = latestPhotos.current;
      if (!into && old.photos.length > 0) throw new Error('not open');
      return { plan: await planPhotos(data, folder, old.photos, into!) };
    } catch (e) {
      if (e instanceof MoveProblem) return { problem: e };
      // An error may name a photo's file or row: only that there was one is logged.
      console.warn('move: the photos couldn’t be looked at');
      return {
        problem: new MoveProblem(
          'The Photos Couldn’t Be Checked',
          'None were copied. Choose the folder again. Keep the old app: its photos are only there.',
        ),
      };
    }
  };

  const choose = async () => {
    if (choosing.current) return; // a second tap while Files is opening
    choosing.current = true;
    setProblem(null);
    try {
      const folder = await pickOldFolder();
      if (!folder) {
        // iOS answers the same for Cancel and for a folder it won't let this app open.
        setProblem({
          title: 'No Folder Was Opened',
          message: 'If you did choose one, iOS didn’t let this app read it. Try again.',
        });
        return;
      }
      setResult(null);
      setCopied(null);
      setStep('copying');
      const old = await readOldCopy(folder, readOldApp);
      const me = { userId, email, serverUrl };
      await checkSameAccount(old, me, store);
      setStep('syncing');
      const photosSynced = syncPhotos();
      await finishSync();
      await checkSameAccount(old, me, store);
      setStep('checking');
      const checked = checkAgainstAccount(old, data);
      const found = await findPhotos(folder, old, photosSynced);
      if (!open.current) return;
      if (ignoreImports(data.db, old.health.ignoredImports)) data.changed(['prefs']);
      setResult({
        checked,
        phoneOnly: old.phoneOnly,
        plan: planCopy(data.db, old.phoneOnly),
        photos: found,
        poses: copyPoses(data, old.poses),
        old: { reminders: old.reminders, health: old.health },
      });
      AccessibilityInfo.announceForAccessibility(summary(checked));
    } catch (e) {
      fail(e);
    } finally {
      choosing.current = false;
      setStep(null);
    }
  };

  const copy = () => {
    if (!result) return;
    setProblem(null);
    try {
      const added = copyPhoneOnly(data, result.phoneOnly);
      setCopied(added);
      setResult({ ...result, plan: planCopy(data.db, result.phoneOnly) });
      AccessibilityInfo.announceForAccessibility(`Copied ${things(added)}.`);
    } catch (e) {
      console.warn('move:', e instanceof Error ? e.message : e);
      fail(
        new MoveProblem(
          'Nothing Was Copied',
          'It couldn’t be saved. Check that this iPhone has some free space, then try again.',
        ),
      );
    }
  };

  return (
    <Page>
      <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        Your diary, foods, goals and weights come from your account. This checks that they all arrived, and
        brings over what lives only on this iPhone.
      </AppText>
      <Section footer="The old app isn’t changed. Keep it, and don’t restore a backup in it while it’s signed in: that would replace your account’s data, here too.">
        <StatusRow
          title="Old App’s Folder"
          subtitle={
            result
              ? 'Chosen in Files'
              : 'Close the old app. Then tap the button below, go to Browse › On My iPhone › MacroTracker, and tap Open.'
          }
          done={result !== null}
          busy={step === 'copying'}
          busyText={STEPS.copying}
        />
        <StatusRow
          title="Check Against Your Account"
          subtitle={result ? summary(result.checked) : 'After you choose the folder'}
          done={result !== null && result.checked.groups.length === 0}
          busy={step === 'syncing' || step === 'checking'}
          busyText={step ? STEPS[step] : ''}
        />
      </Section>
      {problem ? (
        <View testID="move-problem" style={{ gap: 4 }}>
          <AppText variant="headline" accessibilityRole="header" style={{ paddingHorizontal: 16 }}>
            {problem.title}
          </AppText>
          <ErrorText>{problem.message}</ErrorText>
        </View>
      ) : null}
      {result ? <Differences checked={result.checked} /> : null}
      {result ? <OnlyHere result={result} copied={copied} onCopy={copy} /> : null}
      {result ? (
        <PhotosSection data={data} found={result.photos} poses={result.poses} onBusy={setCopyingPhotos} />
      ) : null}
      {result ? <LastSteps data={data} old={result.old} /> : null}
      <AppButton
        title={result || problem ? 'Choose the Folder Again' : 'Choose Folder'}
        kind={result ? 'tinted' : 'prominent'}
        disabled={step !== null || copyingPhotos}
        testID="move-choose"
        onPress={() => void choose()}
      />
    </Page>
  );
}

function StatusRow(p: { title: string; subtitle: string; done: boolean; busy: boolean; busyText: string }) {
  const { colors } = useAppTheme();
  const subtitle = p.busy ? p.busyText : p.subtitle;
  return (
    <View accessible accessibilityLabel={`${p.title}, ${subtitle}`} accessibilityState={{ busy: p.busy }}>
      <RowContent
        title={p.title}
        subtitle={subtitle}
        accessory={
          p.busy ? <ActivityIndicator /> : p.done ? <Icon name="check" size={18} color={colors.tint} /> : null
        }
      />
    </View>
  );
}

function summary({ found, groups }: Checked): string {
  if (groups.length > 0) return count(found.differences.length, 'difference', 'differences');
  const some = KINDS.filter((k: Kind) => found.counts[k] > 0).map((k) => countOf(k, found.counts[k]));
  return some.length > 0
    ? `Everything matches: ${list(some)}`
    : 'Everything matches: there’s nothing in either yet';
}

function Differences({ checked }: { checked: Checked }) {
  if (checked.groups.length === 0) return null;
  return (
    <>
      {checked.groups.map((g) => (
        <Section key={g.where} title={g.title} footer={g.footer || undefined}>
          {g.rows.map((r) => (
            <ListRow key={r.kind} title={r.title} subtitle={r.examples.join('\n')} />
          ))}
        </Section>
      ))}
      <Section title="What to Do">
        {checked.advice.map((a) => (
          <ListRow key={a} title={a} />
        ))}
      </Section>
    </>
  );
}

const things = (p: Pick<CopyPlan, 'foods' | 'stars'>) =>
  list(
    [
      p.stars > 0 ? count(p.stars, 'star', 'stars') : null,
      p.foods > 0 ? count(p.foods, 'Indian recipe', 'Indian recipes') : null,
    ].filter((s) => s !== null),
  ) || 'nothing';

/** Stars on reference foods, and the Indian recipes. */
function OnlyHere({
  result: { phoneOnly, plan },
  copied,
  onCopy,
}: {
  result: Result;
  copied: CopyPlan | null;
  onCopy: () => void;
}) {
  const left = plan.foods + plan.stars > 0;
  const none = phoneOnly.stars.length + phoneOnly.indbFoods.length === 0;
  const notes = [
    plan.removedHere > 0
      ? `${count(plan.removedHere, 'star', 'stars')} copied before and removed here since ${
          plan.removedHere === 1 ? 'stays' : 'stay'
        } removed. To have ${plan.removedHere === 1 ? 'it' : 'them'} back, star the food here.`
      : null,
    phoneOnly.indbLeftOut > 0
      ? `Indian recipes are switched off in the old app, but your diary or recipes use ${count(
          phoneOnly.indbLeftOut,
          'of them',
          'of them',
        )}, shown here as Unknown Food. To bring their names, switch on Indian recipes (INDB) in the old app’s settings, close it, then choose the folder again.`
      : null,
  ].filter((n) => n !== null);
  return (
    <Section title="Only on This iPhone" footer={notes.length > 0 ? notes.join('\n\n') : undefined}>
      <ListRow
        testID="move-phone-only"
        title="Stars and Indian Recipes"
        subtitle={
          copied
            ? `Copied ${things(copied)}`
            : left
              ? `${things(plan)} to copy. They never sync.`
              : none
                ? 'None in the old app'
                : 'Nothing new to copy'
        }
      />
      {left ? <ListRow title="Copy to This App" tone="tint" testID="move-copy" onPress={onCopy} /> : null}
    </Section>
  );
}
