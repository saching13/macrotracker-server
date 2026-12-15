import { space, typography } from '@macrotracker/design-tokens';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { useSession } from '../session';
import { Divider, LinkRow } from '../stats/ui/parts';
import { describeSync, lastSynced } from '../sync/sync-status';
import { useSyncStatus } from '../sync/provider';
import { useTheme } from '../theme';
import { Button, Card, Row, SectionHeader } from '../ui';
import { WEB_IMPORT_PATH, appInfo, webUrl } from './about';

/**
 * The end of Settings: the account (server, email, sign out), sync, import and
 * export (on the web: the phone doesn't run imports or write export files),
 * and About (version, build, licenses).
 */
export function SettingsMore() {
  const { colors } = useTheme();
  const router = useRouter();
  const { serverUrl, email, signOut } = useSession();
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const info = appInfo(Constants.expoConfig, Platform.OS, __DEV__);
  const importUrl = webUrl(serverUrl, WEB_IMPORT_PATH);
  const syncText = describeSync(sync);

  const open = (url: string | null) => {
    setOpenError(null);
    if (!url) return;
    Linking.openURL(url).catch(() => setOpenError(`Couldn’t open ${url}`));
  };

  return (
    <>
      <SectionHeader>Account</SectionHeader>
      <Card>
        <Row label="Email" detail={email ?? ''} testID="settings-email" />
        <Divider />
        <Row label="Server" detail={serverUrl ?? ''} testID="settings-server" />
      </Card>
      <View style={{ marginTop: space.m }}>
        <Button
          title="Sign out"
          tone="danger"
          disabled={busy}
          testID="settings-sign-out"
          onPress={() => {
            setBusy(true);
            void signOut().finally(() => setBusy(false));
          }}
        />
      </View>

      <SectionHeader>Sync</SectionHeader>
      <Card>
        <LinkRow
          icon="sync-outline"
          title={syncText.status}
          detail={`Last synced: ${lastSynced(sync.lastSyncedAt)}`}
          testID="settings-sync"
          onPress={() => router.navigate('/profile')}
        />
      </Card>

      <SectionHeader>Import and export</SectionHeader>
      <Card>
        <LinkRow
          icon="cloud-upload-outline"
          title="Import"
          detail="Hevy, Strong or FitNotes, on the web"
          testID="settings-import"
          onPress={() => open(importUrl)}
        />
        <Divider />
        <LinkRow
          icon="download-outline"
          title="Export"
          detail="JSON or CSV, on the web"
          testID="settings-export"
          onPress={() => open(importUrl)}
        />
      </Card>
      <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
        Imports run on the server and arrive here through sync. Both open {importUrl ?? 'the web app'} in the
        browser; sign in there with the same account.
      </Text>
      {openError ? (
        <Text style={[typography.footnote, styles.hint, { color: colors.danger }]} accessibilityRole="alert">
          {openError}
        </Text>
      ) : null}

      <SectionHeader>About</SectionHeader>
      <Card>
        <Row label="Version" detail={info.label} testID="settings-version" />
        {info.commit ? (
          <>
            <Divider />
            <Row label="Commit" detail={info.commit} />
          </>
        ) : null}
        <Divider />
        <LinkRow
          icon="document-text-outline"
          title="Licenses"
          detail="Figtree, free-exercise-db, open-source libraries"
          testID="settings-licenses"
          onPress={() => router.push('/licenses')}
        />
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  hint: { marginTop: space.s, marginHorizontal: space.l },
});
