import { AppText, ListRow } from '@macrotracker/native-ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSyncStatus } from '../sync/provider';

/** In place of what's worked out from the whole account, until it's here: a spinner, or why it isn't coming. */
export function SyncNotice() {
  const { phase, error, dbError, available, syncNow } = useSyncStatus();
  const stopped =
    phase === 'offline'
      ? 'The server can’t be reached.'
      : phase === 'blocked' || phase === 'error'
        ? (error?.message ?? 'Your account couldn’t be synced.')
        : dbError;
  return (
    <View>
      <View style={styles.text}>
        <AppText color="secondaryLabel">Your plan appears once your whole account is on this phone.</AppText>
        {stopped ? (
          <AppText accessibilityRole="alert">{stopped}</AppText>
        ) : (
          <ActivityIndicator accessibilityLabel="Syncing" style={styles.spinner} />
        )}
      </View>
      {stopped ? <ListRow title="Try Again" tone="tint" disabled={!available} onPress={syncNow} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  text: { padding: 16, gap: 8 },
  spinner: { alignSelf: 'flex-start' },
});
