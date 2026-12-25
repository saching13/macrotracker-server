import {
  AppText,
  ErrorText,
  GroupedList,
  HeaderActions,
  ListRow,
  Page,
  RowContent,
  rowLabel,
  Section,
  Segmented,
  TimeChart,
} from '@macrotracker/native-ui';
import { addDays, body, units } from '@macrotracker/shared';
import { Stack, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { EntryRow } from '../body/entry-row';
import { useDeleteWithUndo } from '../body/use-delete-with-undo';
import { byMonth } from '../body/weights';
import type { MetricsView } from '../data/body';
import { useMetrics } from '../data/body-hooks';
import { useProfile } from '../data/hooks';
import { useActions } from '../data/provider';
import { UNDO_ROOM, UndoBar } from '../diary/undo-bar';
import { messageOf } from '../log/logging';
import { routes, useMetricKey } from '../navigation/routes';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { dateLabel } from '../ui/format';
import { useToday } from '../ui/today';
import { latestText } from './metric-row';
import { type MetricUnit, useMetricUnits } from './units';

/** One measurement: its chart, whether it's pinned, and its entries. */
export function MetricScreen() {
  const metric = body.metricByKey(useMetricKey());
  const metrics = useMetrics();
  return (
    <>
      <Stack.Screen options={{ title: metric?.label ?? 'Measurement' }} />
      {metric === null ? (
        <Page>
          <Section>
            <AppText style={styles.text}>This version of the app doesn’t have this measurement.</AppText>
          </Section>
        </Page>
      ) : metrics ? (
        <Loaded metric={metric} metrics={metrics} />
      ) : (
        <DataNotice />
      )}
    </>
  );
}

function Loaded({ metric, metrics }: { metric: body.Metric; metrics: MetricsView }) {
  const router = useRouter();
  const today = useToday();
  const u = useMetricUnits()(metric);
  const { deleteMeasurement, restoreMeasurement } = useActions();
  const series = metrics.series[metric.key]!;
  const shown = metrics.visible.includes(metric.key);
  const ratio = metric.kind === 'ratio';
  const sections = useMemo(() => byMonth([...series].reverse(), today), [series, today]);
  const del = useCallback(
    async ({ id }: body.MetricPoint) => {
      const rows = id === null ? [] : await deleteMeasurement(id);
      return rows.length > 0 ? rows : null;
    },
    [deleteMeasurement],
  );
  const { message, remove, undo } = useDeleteWithUndo({
    noun: 'Measurement',
    del,
    restore: restoreMeasurement,
  });
  // The form has a field only for what's shown.
  const canLog = shown && !ratio;
  const log = (date?: string) => router.navigate(routes.measure(date));

  return (
    <View style={styles.screen}>
      {canLog ? (
        <HeaderActions actions={[{ icon: 'add', label: 'Log Measurements', onPress: () => log() }]} />
      ) : null}
      <GroupedList
        sections={sections}
        keyOf={(p) => p.id ?? p.date}
        bottomRoom={message ? UNDO_ROOM : 0}
        empty={null}
        header={
          <View style={styles.header}>
            {series.length > 0 ? (
              <Chart metric={metric} series={series} u={u} />
            ) : (
              <Section>
                <AppText style={styles.text}>No measurements yet.</AppText>
              </Section>
            )}
            {ratio ? (
              <MadeFrom metric={metric} series={metrics.series} />
            ) : metric.tip ? (
              <Section title="Where to Measure">
                <AppText style={styles.text}>{metric.tip}</AppText>
              </Section>
            ) : null}
            <Pinning metric={metric} metrics={metrics} />
          </View>
        }
        renderRow={(p) => {
          const day = dateLabel(p.date, today);
          const value = u.format(p.value);
          return p.id === null ? (
            <View accessible accessibilityLabel={rowLabel(day, value)}>
              <RowContent title={day} value={value} />
            </View>
          ) : (
            <EntryRow
              day={day}
              value={value}
              noun="Measurement"
              testID={`measurement-${p.date}-content`}
              items={
                canLog
                  ? [{ key: 'edit', title: 'Edit Measurements', icon: 'edit', onPress: () => log(p.date) }]
                  : []
              }
              onDelete={() => remove(p)}
            />
          );
        }}
      />
      {message ? <UndoBar message={message} onUndo={() => void undo()} /> : null}
    </View>
  );
}

const RANGES = [
  { value: 'days30', label: '30 Days', days: 30, words: 'last 30 days' },
  { value: 'days90', label: '90 Days', days: 90, words: 'last 90 days' },
  { value: 'year', label: 'Year', days: 365, words: 'last year' },
  { value: 'all', label: 'All', days: null, words: 'all' },
] as const;

/** The newest value, and a line over the range chosen. */
function Chart({
  metric,
  series,
  u,
}: {
  metric: body.Metric;
  series: readonly body.MetricPoint[];
  u: MetricUnit;
}) {
  const today = useToday();
  const [picked, setPicked] = useState<(typeof RANGES)[number]['value']>('days90');
  const { days, words } = RANGES.find((r) => r.value === picked)!;
  const line = useMemo(
    () => (days === null ? series : series.filter((p) => p.date > addDays(today, -days))),
    [series, days, today],
  );
  const latest = latestText(series, u, today)!;
  const when = [latest.day, latest.since].filter(Boolean).join(', ');
  return (
    <Section>
      <View style={styles.chart}>
        <View accessible accessibilityLabel={`Latest: ${latest.value}, ${when}`}>
          <AppText variant="title2" style={styles.figures}>
            {latest.value}
          </AppText>
          <AppText variant="footnote" color="secondaryLabel">
            {when}
          </AppText>
        </View>
        <Segmented name="Range" options={RANGES} value={picked} onChange={setPicked} />
        {line.length > 0 ? (
          <TimeChart
            label={`${metric.label}, ${words}`}
            line={line}
            dateText={(d) => dateLabel(d, today)}
            valueText={(p) => (p.line === null ? '' : u.format(p.line))}
          />
        ) : (
          <AppText color="secondaryLabel">{`No measurements in the ${words}.`}</AppText>
        )}
      </View>
    </Section>
  );
}

/** What a ratio is worked out from, each opening where it's kept. */
function MadeFrom({ metric, series }: { metric: body.Metric; series: MetricsView['series'] }) {
  const router = useRouter();
  const unitOf = useMetricUnits();
  const profile = useProfile();
  const height = profile && profile.height_cm > 0 ? profile.height_cm : null;
  const ofHeight = metric.key === 'waist_to_height';
  return (
    <Section
      title="Made From"
      footer={
        ofHeight && height === null ? 'Add your height in Profile to see this.' : (metric.tip ?? undefined)
      }
    >
      {(ofHeight ? ['waist'] : ['waist', 'hips']).map((key) => {
        const from = body.metricByKey(key)!;
        const last = series[key]!.at(-1);
        return (
          <ListRow
            key={key}
            title={from.label}
            value={last ? unitOf(from).format(last.value) : 'None'}
            onPress={() => router.navigate(routes.metric(key))}
          />
        );
      })}
      {ofHeight ? (
        <ListRow
          title="Height"
          value={height === null ? 'Not Set' : units.formatHeight(height, profile!.unit_mass)}
          // With Settings under it, which has the sheet's Close.
          onPress={() => router.navigate('/profile', { withAnchor: true })}
        />
      ) : null}
    </Section>
  );
}

const andList = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** Pin or Unpin; for a hidden measurement, a way to show it. */
function Pinning({
  metric: { key },
  metrics: { visible, pinned },
}: {
  metric: body.Metric;
  metrics: MetricsView;
}) {
  const { setMetricPinned, setMetricVisible } = useActions();
  const [error, setError] = useState<string | null>(null);
  useAnnounce(error);
  const on = pinned.includes(key);
  const run = async (change: () => Promise<string | null>) => {
    setError(null);
    try {
      setError(await change());
    } catch (e) {
      setError(messageOf(e));
    }
  };
  const pin = () =>
    run(async () => {
      if (await setMetricPinned(key, !on)) return null;
      const others = andList(pinned.map((k) => body.metricByKey(k)!.label));
      return `${others} are pinned already, and ${body.MAX_PINNED} is the most. Unpin one first.`;
    });
  const show = () => run(() => setMetricVisible(key, true).then(() => null));
  return (
    <View>
      {visible.includes(key) ? (
        <Section
          footer={on ? 'Pinned: it’s among the first in Body.' : 'Pinned measurements come first in Body.'}
        >
          <ListRow title={on ? 'Unpin' : 'Pin'} tone="tint" onPress={() => void pin()} />
        </Section>
      ) : (
        <Section footer="This measurement is hidden. Showing it adds it to Body and its field to Log Measurements.">
          <ListRow title="Show Measurement" tone="tint" onPress={() => void show()} />
        </Section>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { gap: 24 },
  chart: { padding: 16, gap: 16 },
  text: { padding: 16 },
  figures: { fontVariant: ['tabular-nums'] },
});
