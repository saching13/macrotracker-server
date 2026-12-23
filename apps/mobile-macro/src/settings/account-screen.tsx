import { ListRow, Page, Section, confirm } from '@macrotracker/native-ui';
import { useState } from 'react';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { changes } from './words';

/** Settings › the account: who's signed in, and Sign Out. */
export function AccountScreen() {
  const { email, signOut } = useSession();
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);
  // Another account's changes, which this one signing out doesn't touch.
  const n = sync.error?.code === 'account_mismatch' ? 0 : sync.pending;

  const leave = async () => {
    if (n > 0) {
      const one = n === 1;
      const ok = await confirm({
        title: 'Sign Out?',
        message: `${changes(n)} ${one ? 'hasn’t' : 'haven’t'} synced. ${
          one ? 'It stays' : 'They stay'
        } on this phone, and ${one ? 'syncs' : 'sync'} when you sign in to this account again.`,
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
      </Section>
      <Section footer="What’s on this phone stays, for when you sign in to this account again.">
        <ListRow
          title={busy ? 'Signing Out…' : 'Sign Out'}
          tone="destructive"
          disabled={busy}
          testID="settings-sign-out"
          onPress={() => void leave()}
        />
      </Section>
    </Page>
  );
}
