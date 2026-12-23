import { HeaderActions, ListRow, Page, Section, confirm } from '@macrotracker/native-ui';
import { SyncSections } from '@macrotracker/mobile-core';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';

/** The Settings sheet: who's signed in, sync, and Sign Out. They're here even if the local data can't open. */
export function SettingsScreen() {
  const router = useRouter();
  const { serverUrl, email, signOut } = useSession();
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const leave = async () => {
    const n = sync.pending;
    if (n > 0) {
      const ok = await confirm({
        title: 'Sign Out?',
        message: `${n === 1 ? '1 change hasn’t' : `${n} changes haven’t`} synced. ${
          n === 1 ? 'It stays' : 'They stay'
        } on this phone until you sign in to this account again.`,
        action: 'Sign Out',
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    await signOut().finally(() => setBusy(false));
  };

  return (
    <Page>
      <HeaderActions actions={[{ icon: 'close', label: 'Close', onPress: close }]} />
      <Section>
        <ListRow title="Email" value={email ?? ''} testID="settings-email" />
        <ListRow
          title="Server"
          value={serverUrl ?? ''}
          testID="settings-server"
          onPress={() => router.push('/server')}
        />
      </Section>
      <SyncSections s={sync} data="diary, foods and recipes" />
      <Section>
        <ListRow title="Diary Hours" onPress={() => router.push('/diary-hours')} />
        <ListRow title="Move From the Old App" onPress={() => router.push('/move-from-old-app')} />
      </Section>
      <Section>
        <ListRow
          title="Sign Out"
          tone="destructive"
          disabled={busy}
          testID="settings-sign-out"
          onPress={() => void leave()}
        />
      </Section>
    </Page>
  );
}
