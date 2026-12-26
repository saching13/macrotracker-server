import { confirm, ErrorText, ListRow, Page, Section, SwitchRow } from '@macrotracker/native-ui';
import { useRef, useState } from 'react';
import { Linking } from 'react-native';
import type { MacroData } from '../data/macro-data';
import { useMacroData } from '../data/provider';
import type { HealthChoices } from '../prefs/prefs';
import { useSession } from '../session';
import { syncedAgo, useNow } from '../settings/words';
import { useFinishedSync } from '../sync/use-finished-sync';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { HEALTH, healthDevice, type HealthState, NEEDS_MAC, WHERE } from './device';
import { OldRecords } from './old-health';
import { health, useHealthRun } from './runner';
import { changeChoices, useHealthChoices, useHealthDone, useHealthState } from './settings';
import { problemText } from './words';

const HOW = 'https://github.com/saching13/macrotracker-server/blob/integration/docs/mobile-install.md';
const HEALTH_CONNECT = 'https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata';

/** Settings › Apple Health, or Health Connect. */
export function HealthScreen() {
  const data = useMacroData();
  const { userId } = useSession();
  const choices = useHealthChoices();
  const state = useHealthState();
  if (!data || !userId || !choices || state === null) return <DataNotice />;
  if (state !== 'available') return <NotHere state={state} />;
  return <Health data={data} accountId={userId} choices={choices} />;
}

function NotHere({ state }: { state: Exclude<HealthState, 'available'> }) {
  const [error, setError] = useState<string | null>(null);
  const open = (url: string) => {
    setError(null);
    Linking.openURL(url).catch(() => setError(`Couldn’t open ${url}`));
  };
  return (
    <Page>
      {state === 'install' ? (
        <Section footer="Health Connect is part of Android 14 and later. On an older phone it’s an app to install, or to update.">
          <ListRow title="Get Health Connect" tone="tint" onPress={() => open(HEALTH_CONNECT)} />
        </Section>
      ) : NEEDS_MAC ? (
        <Section footer="Apple only gives Health to an app that was installed from a Mac. Everything else works the same without it.">
          <ListRow title="Needs Installing From a Mac" />
          <ListRow title="How to Install It" tone="tint" onPress={() => open(HOW)} />
        </Section>
      ) : (
        <Section>
          <ListRow title="Health Connect doesn’t work on this phone." />
        </Section>
      )}
      <ErrorText>{error}</ErrorText>
    </Page>
  );
}

type Which = 'readWeight' | 'writeWeight' | 'writeMeals';

const UNFINISHED = {
  offline: 'Your server can’t be reached. Health syncs once your account has.',
  error: 'Your account couldn’t be synced. Health syncs once it has.',
  'not-ready': 'Your data isn’t open yet. Try again in a moment.',
  closed: '',
};

function Health({
  data,
  accountId,
  choices,
}: {
  data: MacroData;
  accountId: string;
  choices: HealthChoices;
}) {
  const run = useHealthRun();
  const done = useHealthDone();
  const now = useNow(done.at);
  const finishSync = useFinishedSync((why) => new Error(UNFINISHED[why]));
  const [working, setWorking] = useState(false);
  // The switch shows on while the system asks.
  const [asking, setAsking] = useState<Which | 'on' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const problem = error ?? (choices.on ? problemText(run) : null);
  useAnnounce(problem);

  /** One thing at a time, and what went wrong with it. */
  const alone = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : null);
    } finally {
      busy.current = false;
      setAsking(null);
      setWorking(false);
    }
  };
  const sync = async () => {
    setWorking(true);
    await finishSync();
    await health.sync();
  };
  const save = (change: Partial<HealthChoices>) => {
    try {
      changeChoices(data, accountId, change);
    } catch (e) {
      console.warn('health:', e instanceof Error ? e.message : e);
      throw new Error('That couldn’t be saved. Check that this phone has some free space, then try again.', {
        cause: e,
      });
    }
  };
  const ask = async (next: HealthChoices) => {
    if (!next.readWeight && !next.writeWeight && !next.writeMeals) return;
    await healthDevice.ask(next).catch((cause: unknown) => {
      throw new Error(`${HEALTH} couldn’t be asked. Try again.`, { cause });
    });
  };

  const turn = (on: boolean) =>
    alone(async () => {
      if (!on) return save({ on: false });
      setAsking('on');
      const sure = await confirm({
        title: `Is ${HEALTH} Off in the Old App?`,
        message:
          'If both apps send your food, it’s there twice. In the old app’s settings, open Health Sync and turn it off first.',
        action: 'It’s Off',
      });
      if (!sure) return;
      await ask(choices);
      save({ on: true, since: data.now().toISOString() });
      await sync();
    });
  const change = (which: Which, on: boolean) =>
    alone(async () => {
      if (on) {
        setAsking(which);
        await ask({ ...choices, [which]: true });
      }
      save({ [which]: on });
    });
  const row = (which: Which, title: string, subtitle: string) => (
    <SwitchRow
      title={title}
      subtitle={subtitle}
      value={choices[which] || asking === which}
      onChange={(on) => void change(which, on)}
    />
  );
  const syncing = working || run.running;

  return (
    <Page>
      <Section
        footer={
          choices.on
            ? undefined
            : `Weigh-ins from your scale and other apps come in from ${HEALTH}, and the food and weigh-ins you log go to it.`
        }
      >
        <SwitchRow title={HEALTH} value={choices.on || asking === 'on'} onChange={(on) => void turn(on)} />
      </Section>
      <ErrorText>{problem}</ErrorText>
      {choices.on ? (
        <>
          <Section
            title="What Syncs"
            footer={`Only what you log from when you turned this on is sent. Imported history never is. Turning something off leaves what’s in ${HEALTH} as it is.`}
          >
            {row(
              'readWeight',
              'Read Weight',
              `From scales and other apps, up to ${NEEDS_MAC ? 90 : 30} days back`,
            )}
            {row('writeWeight', 'Send Weight', 'The weigh-ins you log')}
            {row('writeMeals', 'Send Food', 'Calories, protein, carbs and fat')}
          </Section>
          <Section
            footer={
              choices.readWeight && done.at !== null && done.read === null
                ? `No weigh-ins from other apps have arrived. ${
                    NEEDS_MAC ? 'iOS doesn’t say whether this app may read them. If there are some: ' : ''
                  }${WHERE}`
                : undefined
            }
          >
            <ListRow
              title="Last Sync"
              value={capital(syncedAgo(done.at, now) ?? 'never')}
              testID="health-last"
            />
            <ListRow
              title={syncing ? 'Syncing…' : 'Sync Now'}
              tone="tint"
              disabled={syncing}
              testID="health-sync"
              onPress={() => void alone(sync)}
            />
          </Section>
          <OldRecords data={data} />
        </>
      ) : null}
    </Page>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
