import { appInfo } from '@macrotracker/mobile-core';
import {
  AppButton,
  AppText,
  confirm,
  ErrorText,
  FieldRow,
  ListRow,
  Page,
  ProgressBar,
  RowContent,
  Section,
  SwitchRow,
  useAppTheme,
} from '@macrotracker/native-ui';
import type { backup } from '@macrotracker/shared';
import Constants from 'expo-constants';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, View } from 'react-native';
import type { MacroData } from '../data/macro-data';
import { usePlan } from '../data/plan-hooks';
import { useActions, useMacroData, useReferenceFoods } from '../data/provider';
import { pickFile } from '../files/pick';
import { changes } from '../settings/words';
import { useSyncStatus } from '../sync/provider';
import { useFinishedSync } from '../sync/use-finished-sync';
import { DataNotice } from '../ui/data-notice';
import { exportOf, readHere, rowsChanged } from './contents';
import { shareFile } from './export';
import { fileName, isLocked, MAX_BYTES, openFile, packFile } from './file';
import { WrongPassword } from './password';
import { replaceEverything, review, type Review, type Step } from './replacing';
import { ReviewView } from './review-view';
import { drawn, steps } from './steps';
import { readCopy, undoCopy, type UndoCopy } from './undo';
import { counted, fileProblem, moment, Problem, syncProblem } from './words';

/*
 * Settings › Backups: a file of everything, made or put back. Importing
 * replaces the account's data everywhere, so it goes in steps: the file is
 * read, the account synced, the two shown side by side, and only then, asked
 * once more, replaced (replacing.ts).
 */

type Stage =
  | { at: 'home' }
  | { at: 'working'; text: string; share?: number; cancel?: boolean }
  | { at: 'password'; bytes: Uint8Array; wrong: boolean }
  | { at: 'review'; review: Review; changed: boolean }
  | { at: 'done'; sent: 'sending' | 'waiting' | { later: number } };

const HOME: Stage = { at: 'home' };
const STEPS: Record<Step, string> = {
  saving: 'Saving your account as it is now…',
  syncing: 'Syncing your account…',
  replacing: 'Replacing. This can take a moment…',
};
const SPINNING = 'The password takes a moment…';

const appVersion = () => appInfo(Constants.expoConfig, Platform.OS, __DEV__).version;

export function BackupsScreen() {
  const data = useMacroData();
  return data ? <Backups data={data} /> : <DataNotice />;
}

function Backups({ data }: { data: MacroData }) {
  const { replaceAll } = useActions();
  const finishSync = useFinishedSync(syncProblem);
  const [stage, setStage] = useState<Stage>(HOME);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** What's going on, one thing at a time. */
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  const fail = (e: unknown) => {
    const p =
      e instanceof Problem
        ? e
        : (fileProblem(e) ??
          new Problem('Something Went Wrong', 'Your account is as it was. Close this page, then try again.'));
    // Never the error itself: it may hold a file's name or part of a row.
    if (p !== e && !fileProblem(e)) console.warn('backups:', e instanceof Error ? e.name : 'failed');
    setProblem(p);
    AccessibilityInfo.announceForAccessibility(`${p.title}. ${p.message}`);
  };

  /** Runs `work` unless something is going on. If it fails, the page goes back to `back` and says why. */
  const start = async (
    back: Stage,
    work: (show: (s: Stage) => void, signal: AbortSignal) => Promise<void>,
  ) => {
    if (job.current) return;
    const mine = (job.current = new AbortController());
    const show = (s: Stage) => {
      if (mine.signal.aborted) return;
      setStage(s);
      if (s.at === 'working' && !s.share) AccessibilityInfo.announceForAccessibility(s.text);
    };
    setProblem(null);
    try {
      await work(show, mine.signal);
    } catch (e) {
      if (!mine.signal.aborted) {
        setStage(back);
        fail(e);
      }
    } finally {
      if (job.current === mine) job.current = null;
    }
  };
  const goHome = () => {
    job.current?.abort();
    job.current = null;
    setProblem(null);
    setStage(HOME);
  };

  const exportFile = (password: string | null) =>
    start(HOME, async (show, signal) => {
      show({ at: 'working', text: 'Making the file…', cancel: true });
      await drawn(signal);
      const at = data.now();
      const b = exportOf(data, readHere(data), { at, appVersion: appVersion() });
      const bytes = await packFile(b, password, steps(signal), (share) =>
        show({ at: 'working', text: SPINNING, share, cancel: true }),
      );
      show(HOME);
      // The share sheet may stay open for long, and what happens in it doesn't matter here.
      void shareFile(bytes, fileName(at, password !== null)).catch(fail);
    });

  /** Syncs, then shows the file beside the account. */
  const lookAt = async (file: backup.Backup, show: (s: Stage) => void, signal: AbortSignal) => {
    show({ at: 'working', text: STEPS.syncing, cancel: true });
    await finishSync();
    show({ at: 'working', text: 'Comparing…', cancel: true });
    await drawn(signal);
    show({ at: 'review', review: review(data, file), changed: false });
  };

  const open = async (
    bytes: Uint8Array,
    password: string | null,
    show: (s: Stage) => void,
    signal: AbortSignal,
  ) => {
    show({ at: 'working', text: password === null ? 'Reading the file…' : SPINNING, cancel: true });
    await drawn(signal);
    let file: backup.Backup;
    try {
      file = await openFile(bytes, password, steps(signal), (share) =>
        show({ at: 'working', text: SPINNING, share, cancel: true }),
      );
    } catch (e) {
      if (!(e instanceof WrongPassword)) throw e;
      return show({ at: 'password', bytes, wrong: true });
    }
    await lookAt(file, show, signal);
  };

  const importFile = () =>
    start(HOME, async (show, signal) => {
      const picked = await pickFile({ maxBytes: MAX_BYTES });
      if (!picked) return;
      if (isLocked(picked.bytes)) show({ at: 'password', bytes: picked.bytes, wrong: false });
      else await open(picked.bytes, null, show, signal);
    });

  const undo = (copy: UndoCopy) =>
    start(HOME, async (show, signal) => {
      show({ at: 'working', text: 'Reading the saved copy…', cancel: true });
      await drawn(signal);
      const file = await readCopy(copy).catch(() => {
        throw new Problem(
          'The Saved Copy Can’t Be Read',
          'Your account is as it was. If you have a file, import that instead.',
        );
      });
      await lookAt(file, show, signal);
    });

  const replace = (shown: Review) =>
    start({ at: 'review', review: shown, changed: false }, async (show, signal) => {
      const sure = await confirm({
        title: 'Replace Everything?',
        message:
          'Your account’s data is replaced with the file’s: here, on the web, in the old app and on every phone. Fitness and progress photos stay as they are. To go back, use Undo Last Import on this phone.',
        action: 'Replace Everything',
        destructive: true,
      });
      if (!sure) return;
      const outcome = await replaceEverything(data, shown, {
        replaceAll,
        finishSync,
        signal,
        appVersion: appVersion(),
        onStep: (step) => show({ at: 'working', text: STEPS[step], cancel: step !== 'replacing' }),
      });
      if ('changed' in outcome) {
        AccessibilityInfo.announceForAccessibility('Your account changed. Nothing was replaced.');
        return show({ at: 'review', review: outcome.changed, changed: true });
      }
      AccessibilityInfo.announceForAccessibility('Your account now has what’s in the file.');
      show({ at: 'done', sent: 'sending' });
      try {
        await finishSync();
        await drawn(signal);
        show({ at: 'done', sent: { later: rowsChanged(outcome.rows, readHere(data).rows) } });
      } catch {
        show({ at: 'done', sent: 'waiting' });
      }
    });

  return (
    <Page>
      {problem ? (
        <View testID="backups-problem" style={{ gap: 4 }}>
          <AppText variant="headline" accessibilityRole="header" style={{ paddingHorizontal: 16 }}>
            {problem.title}
          </AppText>
          <ErrorText>{problem.message}</ErrorText>
        </View>
      ) : null}
      {stage.at === 'home' ? (
        <Home
          undo={undoCopy(data.db)}
          onExport={(password) => void exportFile(password)}
          onImport={() => void importFile()}
          onUndo={(copy) => void undo(copy)}
        />
      ) : null}
      {stage.at === 'working' ? <Working {...stage} onCancel={goHome} /> : null}
      {stage.at === 'password' ? (
        <PasswordForm
          wrong={stage.wrong}
          onOpen={(password) => void start(HOME, (show, signal) => open(stage.bytes, password, show, signal))}
          onCancel={goHome}
        />
      ) : null}
      {stage.at === 'review' ? (
        <ReviewView
          review={stage.review}
          changed={stage.changed}
          onReplace={() => void replace(stage.review)}
          onClose={goHome}
        />
      ) : null}
      {stage.at === 'done' ? <Done sent={stage.sent} onClose={goHome} /> : null}
    </Page>
  );
}

/** For a password that isn't an account's: as a one-time code, iOS neither fills in nor covers the fields. */
const usePasswordField = () => {
  const { scheme } = useAppTheme();
  return {
    placeholder: 'Required',
    secureTextEntry: true,
    autoCapitalize: 'none',
    autoCorrect: false,
    textContentType: 'oneTimeCode',
    autoComplete: 'off',
    keyboardAppearance: scheme,
  } as const;
};

/** As the old app asks for: it can open the file too. */
const PASSWORD_MIN = 8;

function Home({
  undo,
  onExport,
  onImport,
  onUndo,
}: {
  undo: UndoCopy | null;
  onExport: (password: string | null) => void;
  onImport: () => void;
  onUndo: (copy: UndoCopy) => void;
}) {
  const { pending } = useSyncStatus();
  const synced = usePlan()?.synced ?? false;
  const foods = useReferenceFoods();
  const field = usePasswordField();
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setError(null);
    if (locked && password.length < PASSWORD_MIN) return setError(`Use at least ${PASSWORD_MIN} characters.`);
    if (locked && password !== again) return setError('The passwords don’t match.');
    setPassword('');
    setAgain('');
    onExport(locked ? password : null);
  };

  const notes = [
    'Your diary, foods, recipes, goals, weights and measurements, in a file that this app and the old one can import.',
    locked ? 'The password can’t be recovered: without it, nobody can open the file.' : null,
    foods === 'copying'
      ? 'The built-in foods are still being copied to this phone. You can export after that.'
      : null,
    foods === 'error'
      ? 'The built-in foods couldn’t be copied to this phone, and the file needs them. Close the app and open it again.'
      : null,
    synced && pending > 0
      ? `${changes(pending)} on this phone ${pending === 1 ? 'hasn’t' : 'haven’t'} synced yet. The file has ${
          pending === 1 ? 'it' : 'them'
        }.`
      : null,
  ].filter((n) => n !== null);

  return (
    <>
      <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        Your server keeps your data, and makes its own backups. A file is for keeping a copy yourself.
        Progress photos aren’t in it.
      </AppText>
      {synced ? null : (
        <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
          Your account is still syncing to this phone. You can export and import when it’s done.
        </AppText>
      )}
      <Section title="Export" footer={notes.join('\n\n')}>
        <SwitchRow
          title="Use a Password"
          value={locked}
          onChange={(on) => {
            setLocked(on);
            setPassword('');
            setAgain('');
            setError(null);
          }}
        />
        {locked ? (
          <FieldRow
            title="Password"
            testID="backups-password"
            value={password}
            onChangeText={setPassword}
            {...field}
          />
        ) : null}
        {locked ? (
          <FieldRow
            title="Confirm"
            testID="backups-confirm"
            value={again}
            onChangeText={setAgain}
            {...field}
          />
        ) : null}
        <ListRow
          title="Export a File"
          tone="tint"
          testID="backups-export"
          disabled={!synced || foods !== 'ready'}
          onPress={submit}
        />
      </Section>
      <ErrorText>{error}</ErrorText>
      <Section
        title="Import"
        footer="Replaces your account’s data with what’s in a file, from this app or the old one. You see what would change first."
      >
        <ListRow
          title="Import a File"
          tone="tint"
          testID="backups-import"
          disabled={!synced}
          onPress={onImport}
        />
      </Section>
      {undo ? (
        <Section footer="Your account as it was just before the last import on this phone. What you added since then goes. You see what would change first.">
          <ListRow
            title="Undo Last Import"
            subtitle={`Goes back to ${moment(undo.at)}`}
            tone="tint"
            testID="backups-undo"
            disabled={!synced}
            onPress={() => onUndo(undo)}
          />
        </Section>
      ) : null}
    </>
  );
}

function Working({
  text,
  share,
  cancel,
  onCancel,
}: {
  text: string;
  share?: number;
  cancel?: boolean;
  onCancel: () => void;
}) {
  return (
    <>
      <Section>
        <View
          accessible
          accessibilityLabel={text}
          accessibilityState={{ busy: true }}
          testID="backups-working"
        >
          <RowContent title={text} accessory={<ActivityIndicator />} />
        </View>
      </Section>
      {share === undefined ? null : (
        <View style={{ paddingHorizontal: 16 }}>
          <ProgressBar share={share} />
        </View>
      )}
      {cancel ? <AppButton title="Cancel" kind="plain" testID="backups-cancel" onPress={onCancel} /> : null}
    </>
  );
}

function PasswordForm({
  wrong,
  onOpen,
  onCancel,
}: {
  wrong: boolean;
  onOpen: (password: string) => void;
  onCancel: () => void;
}) {
  const field = usePasswordField();
  const [password, setPassword] = useState('');
  const submit = () => {
    if (!password) return;
    setPassword('');
    onOpen(password);
  };
  return (
    <>
      <Section title="This File Has a Password" footer="The one it was exported with.">
        <FieldRow
          title="Password"
          testID="backups-open-password"
          value={password}
          onChangeText={setPassword}
          returnKeyType="go"
          onSubmitEditing={submit}
          {...field}
        />
      </Section>
      <ErrorText>
        {wrong
          ? 'That password doesn’t open this file. If you’re sure of it, the file may be damaged.'
          : null}
      </ErrorText>
      <AppButton title="Open File" testID="backups-open" disabled={!password} onPress={submit} />
      <AppButton title="Cancel" kind="plain" onPress={onCancel} />
    </>
  );
}

function Done({ sent, onClose }: { sent: 'sending' | 'waiting' | { later: number }; onClose: () => void }) {
  const text =
    sent === 'sending'
      ? 'Sending it to your server. The web and your other devices get it from there.'
      : sent === 'waiting'
        ? 'It’s on this phone, but hasn’t all reached your server yet. The rest goes by itself when this phone can sync. Until then, the web and your other devices don’t have it.'
        : sent.later === 0
          ? 'It’s on your server too. Your other devices get it the next time they sync.'
          : `It’s on your server too. ${counted(sent.later, 'item', 'items')} in your account ${
              sent.later === 1 ? 'isn’t' : 'aren’t'
            } as in the file: something was changed on another device meanwhile, or your server refused part of it.`;
  return (
    <>
      <Section>
        <View
          accessible
          accessibilityLabel={`Your account now has what’s in the file. ${text}`}
          testID="backups-done"
        >
          <RowContent
            title="Your Account Now Has What’s in the File"
            subtitle={text}
            accessory={sent === 'sending' ? <ActivityIndicator /> : undefined}
          />
        </View>
      </Section>
      <AppButton title="Done" kind="tinted" onPress={onClose} />
    </>
  );
}
