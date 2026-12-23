import { OtherAccountSection } from '@macrotracker/mobile-core';
import { ErrorText, HeaderActions, ListRow, Page, PickerRow, Section } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useDiaryHours, useProfile } from '../data/hooks';
import { useActions, useDataState } from '../data/provider';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { hostOf } from './connect';
import { regionsText, useFoodRegions } from './food-regions';
import { diaryHoursText } from '../ui/format';
import { DATA, syncLine, useNow } from './words';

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
          subtitle={syncLine(sync, now)}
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
      <OtherAccountSection s={sync} data={DATA} />
      {state === 'ready' ? <Preferences /> : null}
      <Section title="Data">
        <ListRow title="Move From the Old App" onPress={() => router.navigate('/move-from-old-app')} />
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
  const { setUnits } = useActions();
  const [error, setError] = useState<string | null>(null);
  const change = (units: Parameters<typeof setUnits>[0]) => {
    setError(null);
    setUnits(units).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <>
      <ErrorText>{error}</ErrorText>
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
      </Section>
    </>
  );
}
