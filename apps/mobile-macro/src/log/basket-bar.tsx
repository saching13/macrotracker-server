import { apple } from '@macrotracker/design-tokens';
import { AppButton, AppText, ErrorText, useAppTheme, useLargeText } from '@macrotracker/native-ui';
import { units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useDiaryDay } from '../data/hooks';
import { routes } from '../navigation/routes';
import { useEnergy } from '../ui/energy';
import { formatNumber } from '../ui/format';
import { useToday } from '../ui/today';
import { BottomBar } from './bar-page';
import { useLogBasket } from './basket';
import type { LogParams } from './diary-date';
import type { Logging } from './logging';

export const foodsText = (n: number) => (n === 1 ? '1 food' : `${n} foods`);

/** "342 kcal · 961 left after": what's picked, against what the day has left. */
export function useBasketText({ date }: LogParams): string {
  const today = useToday();
  const day = useDiaryDay(date ?? today);
  const { totals } = useLogBasket();
  const energy = useEnergy();
  const picked = `${energy.format(totals.kcal)} ${energy.unit}`;
  if (!day?.targets) return picked;
  // Rounded before subtracting, as the Diary does, so this is what it will say after logging.
  const whole = (kcal: number) => Math.round(units.kcalToDisplay(kcal, energy.unit === 'kJ' ? 'kj' : 'kcal'));
  const left = whole(day.targets.kcal) - whole(day.totals.kcal + totals.kcal);
  return `${picked} · ${formatNumber(Math.abs(left))} ${left < 0 ? 'over' : 'left'} after`;
}

/** The foods picked so far. Tapping it lists them; its button logs them all. */
export function BasketBar({ log, logging }: { log: LogParams; logging: Logging }) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const stacked = useLargeText();
  const { items } = useLogBasket();
  const text = useBasketText(log);
  if (items.length === 0) return null;
  return (
    <BottomBar>
      <ErrorText>{logging.error}</ErrorText>
      <View style={stacked ? styles.stacked : styles.row}>
        <Pressable
          testID="basket"
          accessibilityRole="button"
          accessibilityLabel={`${foodsText(items.length)} picked, ${text}`}
          accessibilityHint="Lists them"
          onPress={() => router.navigate(routes.picked(log))}
          style={({ pressed }) => [styles.text, pressed ? { backgroundColor: colors.fill } : null]}
        >
          <AppText variant="headline">{foodsText(items.length)}</AppText>
          <AppText variant="footnote" color="secondaryLabel" style={styles.number}>
            {text}
          </AppText>
        </Pressable>
        <AppButton title="Log Foods" disabled={logging.busy} onPress={() => void logging.logAll()} />
      </View>
    </BottomBar>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stacked: { gap: 10 },
  text: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: apple.metrics.minTouch,
    justifyContent: 'center',
    borderRadius: 12,
    paddingHorizontal: 4,
  },
  number: { fontVariant: ['tabular-nums'] },
});
