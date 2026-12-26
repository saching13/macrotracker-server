import { AppText, confirm, ErrorText, ListRow, Section } from '@macrotracker/native-ui';
import { desc, eq, like } from 'drizzle-orm';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useLive } from '../data/hooks';
import type { MacroData } from '../data/macro-data';
import { log_entries, weight_entries } from '../db/schema';
import { useSession } from '../session';
import { HEALTH, NEEDS_MAC } from './device';
import { sendAgain, useHealthChoices, useHealthState } from './settings';
import { isOldApps, OLD_MARK } from './wanted';

/* What the old app has put in Health, which only that app can change. */

/** Its marks don't say which: on Android they may have come from an iPhone. */
const OLD_PLACE = NEEDS_MAC ? HEALTH : 'Apple Health or Health Connect';

const TABLES = ['log_entries', 'weight_entries'] as const;

/** The newest one says it for all: Send Again takes over those up to a time. */
const hasOldRecords = (data: MacroData, again: string | null): boolean =>
  [log_entries, weight_entries].some((t) => {
    const newest = data.db
      .select({ health_uuid: t.health_uuid, created_at: t.created_at })
      .from(t)
      .where(like(t.health_uuid, `${OLD_MARK}%`))
      .orderBy(desc(t.created_at))
      .limit(1)
      .get();
    return newest !== undefined && isOldApps(newest, again);
  });

function useOldRecords(): boolean {
  const again = useHealthChoices()?.again ?? null;
  return useLive(TABLES, (d) => hasOldRecords(d, again), [again]) ?? false;
}

/** With Health on here: leave the old app's records, or send them again. Nothing when it has none. */
export function OldRecords({ data }: { data: MacroData }) {
  const { userId } = useSession();
  const there = useOldRecords();
  const [error, setError] = useState<string | null>(null);
  if (!there || !userId) return null;
  const again = async () => {
    const ok = await confirm({
      title: 'Did You Delete the Old App’s Records?',
      message: `If they’re still in ${HEALTH}, or the old app still sends to it, your food and weigh-ins will be there twice.`,
      action: 'Send Again',
    });
    if (!ok) return;
    setError(null);
    try {
      sendAgain(data, userId);
    } catch (e) {
      console.warn('health:', e instanceof Error ? e.message : e);
      setError('That couldn’t be saved. Check that this phone has some free space, then try again.');
    }
  };
  return (
    <>
      <Section
        title="The Old App’s Records"
        footer={`Leave them as they are, or have this app send them instead. For that, delete them first${
          NEEDS_MAC
            ? ': in the Health app, tap your profile picture, then Apps › MacroTracker › Delete All Data. If MacroTracker is there twice, do it for both'
            : ' in Health Connect'
        }. Then tap Send Again.`}
      >
        <ListRow
          title={`The old app has put some of your food and weigh-ins in ${OLD_PLACE}. Only that app can change those.`}
        />
        <ListRow title="Send Again" tone="tint" testID="health-send-again" onPress={() => void again()} />
      </Section>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** In Move From the Old App. `on`: Health is on there. Nothing if the old app never used it. */
export function OldHealth({ data, on }: { data: MacroData; on: boolean }) {
  const router = useRouter();
  const state = useHealthState();
  const there = useOldRecords();
  const here = useHealthChoices()?.on ?? false;
  if (state === null || (!on && !there)) return null;
  const usable = state !== 'none';
  return (
    <>
      <Section title={HEALTH}>
        {on ? (
          <ListRow
            title="On in the Old App"
            subtitle={
              usable
                ? 'Turn it off there first: in its settings, open Health Sync. If both apps send your food, it’s there twice.'
                : 'Leave it on there. This app can’t use it on this phone yet.'
            }
          />
        ) : (
          <ListRow title="Off in the Old App" />
        )}
        <ListRow
          title={`${HEALTH} in This App`}
          value={here && usable ? 'On' : 'Off'}
          testID="move-health"
          onPress={() => router.navigate('/health')}
        />
      </Section>
      {here && usable ? <OldRecords data={data} /> : null}
    </>
  );
}

/** For an edited diary entry that the old app has put in Health: what this edit doesn't change. */
export function OldHealthNote({ entryId }: { entryId: string }) {
  const again = useHealthChoices()?.again ?? null;
  const old = useLive(
    TABLES,
    (d) => {
      const row = d.db
        .select({ health_uuid: log_entries.health_uuid, created_at: log_entries.created_at })
        .from(log_entries)
        .where(eq(log_entries.id, entryId))
        .get();
      return row !== undefined && isOldApps(row, again);
    },
    [entryId, again],
  );
  if (!old) return null;
  return (
    <AppText variant="footnote" color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
      {`${OLD_PLACE} keeps the old numbers. Only the old app can change them.`}
    </AppText>
  );
}
