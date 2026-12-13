import { space } from '@macrotracker/design-tokens';
import { useState } from 'react';
import { View } from 'react-native';
import { useSession } from '../../src/session';
import { SyncStatusCard } from '../../src/sync/sync-status';
import { Button, Card, Row, Screen, SectionHeader } from '../../src/ui';

export default function Profile() {
  const { serverUrl, email, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Screen title="Profile">
      <SectionHeader>Account</SectionHeader>
      <Card>
        <Row label="Email" detail={email ?? ''} />
        <Row label="Server" detail={serverUrl ?? ''} />
      </Card>
      <SectionHeader>Sync</SectionHeader>
      <SyncStatusCard />
      <View style={{ marginTop: space.xl }}>
        <Button
          title="Sign out"
          tone="danger"
          disabled={busy}
          onPress={() => {
            setBusy(true);
            void signOut().finally(() => setBusy(false));
          }}
        />
      </View>
    </Screen>
  );
}
