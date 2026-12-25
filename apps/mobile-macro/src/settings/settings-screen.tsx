import { OtherAccountSection } from '@macrotracker/mobile-core';
import { POSE_LABEL } from '@macrotracker/mobile-photos';
import { ErrorText, HeaderActions, ListRow, Page, PickerRow, Section } from '@macrotracker/native-ui';
import type { PhotoPose } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useDiaryHours, usePhotoPoses, useProfile } from '../data/hooks';
import { usePlan } from '../data/plan-hooks';
import { useActions, useDataState } from '../data/provider';
import { HEALTH, NEEDS_MAC } from '../health/device';
import { useHealthChoices, useHealthState } from '../health/settings';
import { CHECK_IN_DAYS } from '../plan/words';
import { useUnsyncedPhotos } from '../photos/provider';
import { OFFERED_POSES } from '../photos/poses';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { hostOf } from './connect';
import { regionsText, useFoodRegions } from './food-regions';
import { diaryHoursText } from '../ui/format';
import { useAllSync } from './waiting';
import { DATA, notUploaded, syncLine, useNow } from './words';

const WEIGHT = [
  { value: 'kg', label: 'kg, cm' },
  { value: 'lb', label: 'lb, ft' },
] as const;
const ENERGY = [
  { value: 'kcal', label: 'kcal' },
  { value: 'kj', label: 'kJ' },
] as const;

/**
 * The Settings sheet. The account and server are here even if the local data
 * can't open. Rows for what isn't built yet are left out.
 */
export function SettingsScreen() {
  const router = useRouter();
  const { serverUrl, email } = useSession();
  const sync = useSyncStatus();
  const all = useAllSync();
  const theirPhotos = useUnsyncedPhotos();
  const now = useNow(sync.lastSyncedAt);
  const state = useDataState();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Page>
      <HeaderActions actions={[{ icon: 'close', label: 'Close', onPress: close }]} />
      <Section
        footer={
          state === 'error'
            ? 'The diary on this phone couldn’t be opened. Close the app and open it again.'
            : state === 'other-account'
              ? 'This phone still has another account’s diary.'
              : undefined
        }
      >
        <ListRow
          title={email ?? 'Account'}
          subtitle={syncLine(all, now)}
          testID="settings-account"
          onPress={() => router.navigate('/account')}
        />
        <ListRow
          title="Server"
          value={hostOf(serverUrl ?? '')}
          testID="settings-server"
          onPress={() => router.navigate('/server')}
        />
      </Section>
      <OtherAccountSection s={sync} data={DATA} alsoDeletes={notUploaded(theirPhotos)} />
      {state === 'ready' ? <Preferences /> : null}
      <Section title="Data">
        <ListRow title="Move From the Old App" onPress={() => router.navigate('/move-from-old-app')} />
        <ListRow title="Import History" onPress={() => router.navigate('/import-history')} />
        <ListRow title="Backups" onPress={() => router.navigate('/backups')} />
        <ListRow
          title="About and Licenses"
          testID="settings-about"
          onPress={() => router.navigate('/about')}
        />
      </Section>
    </Page>
  );
}

function Preferences() {
  const router = useRouter();
  const profile = useProfile();
  const hours = useDiaryHours();
  const regions = useFoodRegions();
  const poses = usePhotoPoses();
  const view = usePlan();
  const { setCheckInDay, setUnits } = useActions();
  const [error, setError] = useState<string | null>(null);
  const saved = (write: Promise<void>) => {
    setError(null);
    write.catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const change = (units: Parameters<typeof setUnits>[0]) => saved(setUnits(units));
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {profile ? (
        <Section>
          <ListRow title="Profile" onPress={() => router.navigate('/profile')} />
        </Section>
      ) : view?.synced ? (
        // Until the whole account is here, its profile may still be on the way.
        <Section footer="A few questions, then you have daily calories and macros to follow.">
          <ListRow title="Set Up Your Plan" tone="tint" onPress={() => router.navigate('/setup')} />
        </Section>
      ) : null}
      {/* Units are part of the profile, which a new account doesn't have yet. */}
      {profile ? (
        <Section title="Units">
          <PickerRow
            title="Weight and Size"
            value={profile.unit_mass === 'lb' ? 'lb' : 'kg'}
            choices={WEIGHT}
            onChange={(mass) => change({ mass })}
          />
          <PickerRow
            title="Energy"
            value={profile.unit_energy === 'kj' ? 'kj' : 'kcal'}
            choices={ENERGY}
            onChange={(energy) => change({ energy })}
          />
        </Section>
      ) : null}
      <Section title="Tracking">
        {profile && view ? (
          <PickerRow
            title="Check-In Day"
            value={String(view.checkInDow)}
            choices={CHECK_IN_DAYS}
            onChange={(day) => {
              if (day !== String(view.checkInDow)) saved(setCheckInDay(Number(day)));
            }}
          />
        ) : null}
        <ListRow
          title="Diary Hours"
          value={diaryHoursText(hours)}
          onPress={() => router.navigate('/diary-hours')}
        />
        <ListRow
          title="Food Regions"
          value={regionsText(regions ?? [])}
          onPress={() => router.navigate('/food-regions')}
        />
        <ListRow title="Reminders" onPress={() => router.navigate('/reminders')} />
        <HealthRow />
      </Section>
      <Section title="Body">
        <ListRow title="Measurements Shown" onPress={() => router.navigate('/measurements-shown')} />
        <ListRow
          title="Photo Poses"
          value={posesText(poses)}
          onPress={() => router.navigate('/photo-poses')}
        />
      </Section>
    </>
  );
}

function HealthRow() {
  const router = useRouter();
  const state = useHealthState();
  const on = useHealthChoices()?.on ?? false;
  return (
    <ListRow
      title={HEALTH}
      subtitle={state === 'none' && NEEDS_MAC ? 'Needs installing from a Mac' : undefined}
      value={state === 'available' ? (on ? 'On' : 'Off') : undefined}
      onPress={() => router.navigate('/health')}
    />
  );
}

/** "All", or "Front, Side". */
const posesText = (poses: readonly PhotoPose[]) =>
  poses.length === OFFERED_POSES.length ? 'All' : poses.map((p) => POSE_LABEL[p]).join(', ');
