import { AppText, ErrorText, ListRow, Section } from '@macrotracker/native-ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSyncStatus } from '../sync/provider';

/** In place of the trend until the whole account is here: that it's coming, or why it stopped. */
export function SyncNotice() {
  const { phase, error, syncNow } = useSyncStatus();
  const stopped = phase === 'offline' || phase === 'error' || phase === 'blocked';
  return (
    <View style={styles.notice}>
      <Section>
        <View style={styles.text}>
          <AppText color="secondaryLabel" style={styles.words}>
            Your plan appears once your whole account is on this phone.
          </AppText>
          {stopped ? null : <ActivityIndicator accessibilityLabel="Syncing" />}
        </View>
        {stopped ? <ListRow title="Try Again" tone="tint" onPress={syncNow} /> : null}
      </Section>
      {stopped ? <ErrorText>{error?.message ?? 'Couldn’t sync.'}</ErrorText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { gap: 8 },
  text: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  words: { flex: 1 },
});
