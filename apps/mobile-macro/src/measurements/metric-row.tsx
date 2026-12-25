import { Icon, RowContent, useAppTheme } from '@macrotracker/native-ui';
import type { body } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { Pressable } from 'react-native';
import { routes } from '../navigation/routes';
import { dateLabel } from '../ui/format';
import { useToday } from '../ui/today';
import { type MetricUnit, useMetricUnits } from './units';

/** A series' newest value, and how far it is from the one before; null when there's none. */
export function latestText(series: readonly body.MetricPoint[], u: MetricUnit, today: string) {
  const last = series.at(-1);
  if (!last) return null;
  const before = series.at(-2);
  const change = before ? u.change(last.value - before.value) : null;
  const day = dateLabel(last.date, today);
  const since = before && change ? `${change} since ${dateLabel(before.date, today)}` : null;
  return { value: u.format(last.value), day, change, since };
}

/** A measurement in a list, which opens it: its newest value, the day, and the change since the one before. */
export function MetricRow({
  metric,
  series,
  pinned,
}: {
  metric: body.Metric;
  series: readonly body.MetricPoint[];
  pinned: boolean;
}) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const today = useToday();
  const u = useMetricUnits()(metric);
  const latest = latestText(series, u, today);
  const none =
    metric.key === 'waist_to_height'
      ? 'From waist and height'
      : metric.key === 'waist_to_hip'
        ? 'From waist and hips'
        : 'Not measured yet';
  const said = latest ? [latest.value, latest.day, latest.since].filter(Boolean).join(', ') : none;
  return (
    <Pressable
      testID={`metric-${metric.key}`}
      accessibilityRole="button"
      accessibilityLabel={`${metric.label}${pinned ? ', pinned' : ''}: ${said}`}
      // `navigate`, not `push`: a double tap opens one.
      onPress={() => router.navigate(routes.metric(metric.key))}
      style={({ pressed }) => (pressed ? { backgroundColor: colors.fill } : null)}
    >
      <RowContent
        testID={`metric-${metric.key}-content`}
        title={metric.label}
        subtitle={(pinned ? 'Pinned · ' : '') + (latest?.day ?? none)}
        value={latest ? [latest.value, latest.change].filter(Boolean).join('\n') : undefined}
        accessory={<Icon name="chevron" size={14} color={colors.tertiaryLabel} />}
      />
    </Pressable>
  );
}
