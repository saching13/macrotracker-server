import { AppButton, AppText, Page } from '@macrotracker/native-ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSyncStatus } from '../sync/provider';

/** Something that has to come first, and the way there. */
export function FirstDo({ text, button, onPress }: { text: string; button: string; onPress: () => void }) {
  return (
    <Page>
      <AppText style={styles.text}>{text}</AppText>
      <AppButton title={button} onPress={onPress} />
    </Page>
  );
}

/** Before the first full sync: that it's coming, or why it stopped. */
export function StillSyncing() {
  const { phase, error, dbError, available, syncNow } = useSyncStatus();
  const stopped =
    dbError !== null
      ? 'The data on this phone couldn’t be opened.'
      : phase === 'offline'
        ? 'Your server couldn’t be reached.'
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
        <View style={styles.stopped}>
          <AppText accessibilityRole="alert" style={styles.text}>
            {stopped}
          </AppText>
          <AppButton title="Try Again" kind="tinted" disabled={!available} onPress={syncNow} />
        </View>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({ text: { paddingHorizontal: 16 }, stopped: { gap: 16 } });
