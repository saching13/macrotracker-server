import { apple } from '@macrotracker/design-tokens';
import type { CompareDays } from '@macrotracker/mobile-photos';
import { AppButton, AppText, Section, useAppTheme } from '@macrotracker/native-ui';
import { type ReactNode, useCallback, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useToday } from '../../ui/today';
import { DateRow } from '../../ui/date-row';

/** Asks for two days in a sheet; null when canceled. Render `sheet` somewhere in the screen. */
export function useDatesSheet(): {
  choose: (now: CompareDays) => Promise<CompareDays | null>;
  sheet: ReactNode;
} {
  const [open, setOpen] = useState<{ now: CompareDays; answer: (d: CompareDays | null) => void } | null>(
    null,
  );
  const choose = useCallback(
    (now: CompareDays) => new Promise<CompareDays | null>((answer) => setOpen({ now, answer })),
    [],
  );
  const sheet = open ? (
    <DatesSheet
      now={open.now}
      onDone={(days) => {
        setOpen(null);
        open.answer(days);
      }}
    />
  ) : null;
  return { choose, sheet };
}

function DatesSheet({ now, onDone }: { now: CompareDays; onDone: (days: CompareDays | null) => void }) {
  const { colors } = useAppTheme();
  const { bottom } = useSafeAreaInsets();
  const today = useToday();
  const [{ before, after }, setDays] = useState(now);
  const cancel = () => onDone(null);
  return (
    <Modal transparent animationType="fade" visible onRequestClose={cancel}>
      <View accessibilityViewIsModal style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Cancel"
          accessibilityRole="button"
          style={styles.outside}
          onPress={cancel}
        />
        <View
          onAccessibilityEscape={cancel}
          style={[
            styles.sheet,
            { backgroundColor: colors.groupedBackground, paddingBottom: Math.max(bottom, 16) },
          ]}
        >
          <AppText variant="headline" accessibilityRole="header" style={styles.title}>
            Choose Dates
          </AppText>
          <Section>
            <DateRow
              title="From"
              testID="compare-from"
              date={before}
              today={today}
              // The second day is never before the first.
              onChange={(to) => setDays({ before: to, after: after < to ? to : after })}
            />
            <DateRow
              title="To"
              testID="compare-to"
              date={after}
              today={today}
              from={before}
              onChange={(to) => setDays({ before, after: to })}
            />
          </Section>
          <AppButton title="Done" onPress={() => onDone({ before, after })} />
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
    gap: 16,
    borderTopLeftRadius: apple.metrics.listRadius,
    borderTopRightRadius: apple.metrics.listRadius,
    borderCurve: 'continuous',
  },
  title: { textAlign: 'center' },
});
