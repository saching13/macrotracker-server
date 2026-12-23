import DateTimePicker from '@expo/ui/community/datetime-picker';
import { apple } from '@macrotracker/design-tokens';
import { AppButton, AppText, useAppTheme } from '@macrotracker/native-ui';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { localTime } from '../time';

const toDate = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  // A day when no country's clocks change.
  return new Date(2000, 0, 1, h, m);
};

/** The system's time picker over the screen: its wheels in a sheet on iOS, its dialog on Android. Render it to open it. */
export function TimePicker({
  time,
  onChange,
  onClose,
  onNow,
}: {
  /** `HH:mm`. */
  time: string;
  onChange: (time: string) => void;
  /** Called after `onChange` and `onNow` too. */
  onClose: () => void;
  /** Offers to follow the clock again. */
  onNow?: () => void;
}) {
  const { colors, scheme } = useAppTheme();
  const { bottom } = useSafeAreaInsets();
  const [value, setValue] = useState(() => toDate(time));
  const finish = (act?: () => void) => {
    act?.();
    onClose();
  };
  if (Platform.OS !== 'ios') {
    return (
      <DateTimePicker
        mode="time"
        value={value}
        onValueChange={(_, d) => finish(() => onChange(localTime(d)))}
        onDismiss={onClose}
      />
    );
  }
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Cancel"
          accessibilityRole="button"
          style={styles.outside}
          onPress={onClose}
        />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={[
            styles.sheet,
            { backgroundColor: colors.secondaryGroupedBackground, paddingBottom: Math.max(bottom, 16) },
          ]}
        >
          <AppText variant="headline" accessibilityRole="header" style={styles.title}>
            Time
          </AppText>
          <DateTimePicker
            mode="time"
            display="spinner"
            value={value}
            themeVariant={scheme}
            onValueChange={(_, d) => setValue(d)}
          />
          {onNow ? <AppButton title="Use Current Time" kind="tinted" onPress={() => finish(onNow)} /> : null}
          <AppButton title="Done" onPress={() => finish(() => onChange(localTime(value)))} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  outside: { flex: 1 },
  sheet: {
    padding: 16,
    gap: 10,
    borderTopLeftRadius: apple.metrics.listRadius,
    borderTopRightRadius: apple.metrics.listRadius,
    borderCurve: 'continuous',
  },
  title: { textAlign: 'center' },
});
