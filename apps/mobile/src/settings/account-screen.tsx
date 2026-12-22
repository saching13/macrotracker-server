import { ListRow, Page, Section, confirm } from '@macrotracker/native-ui';
import { useState } from 'react';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { SyncSections } from '../sync/sync-status';

/** Settings › Account: who's signed in and where, sync, and Sign Out. */
export function AccountScreen() {
  const { serverUrl, email, signOut } = useSession();
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);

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
      <Section>
        <ListRow title="Email" value={email ?? ''} testID="settings-email" />
        <ListRow title="Server" value={serverUrl ?? ''} testID="settings-server" />
      </Section>
      <SyncSections s={sync} />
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
