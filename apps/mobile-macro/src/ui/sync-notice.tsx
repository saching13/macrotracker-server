import { AppText, ListRow, Page, Section } from '@macrotracker/native-ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSyncStatus } from '../sync/provider';

/**
 * In place of what's worked out from the whole account, until it's here: half
 * an account would give wrong numbers. A spinner, or why it isn't coming.
 * Goes in a `Section`.
 */
export function SyncNotice({
  text = 'Your plan appears once your whole account is on this phone.',
}: {
  text?: string;
}) {
  const { phase, error, dbError, available, syncNow } = useSyncStatus();
  const stopped = dbError
    ? 'The data on this phone couldn’t be opened.'
    : phase === 'offline'
      ? 'Your server can’t be reached.'
      : phase === 'blocked' || phase === 'error'
        ? (error?.message ?? 'Your account couldn’t be synced.')
        : null;
  return (
    <View>
      <View style={styles.text}>
        <AppText color="secondaryLabel">{text}</AppText>
        {stopped === null ? (
          <ActivityIndicator accessibilityLabel="Syncing" style={styles.spinner} />
        ) : (
          <AppText accessibilityRole="alert">{stopped}</AppText>
        )}
      </View>
      {stopped === null ? null : (
        <ListRow title="Try Again" tone="tint" disabled={!available} onPress={syncNow} />
      )}
    </View>
  );
}

/** The same, as a whole screen. */
export function SyncNoticePage() {
  return (
    <Page>
      <Section>
        <SyncNotice />
      </Section>
    </Page>
  );
}

const styles = StyleSheet.create({
  text: { padding: 16, gap: 8 },
  spinner: { alignSelf: 'flex-start' },
});
