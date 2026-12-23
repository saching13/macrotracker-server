import { AppText, Page } from '@macrotracker/native-ui';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { TryAgain } from '../library/parts';
import { useSyncStatus } from '../sync/provider';

/** Before the first full sync there's no plan to show: half an account would give wrong numbers. */
export function StillSyncing() {
  const { phase, error, syncNow } = useSyncStatus();
  const stopped =
    phase === 'offline'
      ? 'Your server can’t be reached.'
      : phase === 'error' || phase === 'blocked'
        ? (error?.message ?? 'The sync stopped.')
        : null;
  return (
    <Page>
      <AppText color="secondaryLabel" style={styles.text}>
        Your plan appears once your whole account is on this phone.
      </AppText>
      {stopped === null ? (
        <ActivityIndicator accessibilityLabel="Syncing" />
      ) : (
        <TryAgain problem={stopped} onRetry={syncNow} />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({ text: { paddingHorizontal: 16 } });
