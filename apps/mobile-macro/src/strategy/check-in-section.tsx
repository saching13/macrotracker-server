import { AppButton, AppText, ListRow, notify, PickerRow, Section } from '@macrotracker/native-ui';
import type { engine } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useActions } from '../data/provider';
import { CHECK_IN_DAYS } from '../plan/words';
import { nextCheckInText } from './words';

/** When the next check-in is, and the way to it. */
export function CheckInSection({
  status,
  dow,
}: {
  /** Null when there's nothing to check in on yet: then there's only the day to choose. */
  status: engine.CheckInStatus | null;
  dow: number;
}) {
  const router = useRouter();
  const { setCheckInDay } = useActions();
  const open = () => router.navigate('/check-in');
  const choose = (value: string) => {
    if (value === String(dow)) return;
    setCheckInDay(Number(value)).catch((e: unknown) =>
      notify('Couldn’t Change the Day', e instanceof Error ? e.message : String(e)),
    );
  };
  return (
    <Section title="Check-In">
      {status?.isDue ? (
        <View style={styles.card}>
          <AppText variant="headline">Your weekly check-in is ready</AppText>
          <AppButton title="Check In" onPress={open} />
        </View>
      ) : null}
      {status && !status.isDue ? <ListRow title="Next Check-In" value={nextCheckInText(status)} /> : null}
      {status?.canCheckInEarly ? <ListRow title="Check In Early" tone="tint" onPress={open} /> : null}
      <PickerRow
        testID="check-in-day"
        title="Check-In Day"
        value={String(dow)}
        choices={CHECK_IN_DAYS}
        onChange={choose}
      />
    </Section>
  );
}

const styles = StyleSheet.create({ card: { padding: 16, gap: 12 } });
