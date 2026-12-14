import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import { useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { dayLabel } from '../../routines/planned';
import { Loading, StackPage } from '../../stack-page';
import { Segmented } from '../../stats/ui/charts';
import { Divider } from '../../stats/ui/parts';
import { NO_SOURCES } from '../../stats/data';
import { useStatsSources } from '../../stats/use-stats';
import { useTheme } from '../../theme';
import { Body, Button, Card, SectionHeader } from '../../ui';
import { PhotosSection } from '../../photos/ui/photos-section';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';
import {
  MEASURES,
  METRICS,
  type MetricKey,
  RANGES,
  RANGE_LABEL,
  type Range,
  type WeightSource,
  chartView,
  measurementsByDate,
  summaryLine,
} from '../measures';
import { MeasureChart } from './measure-chart';

/**
 * Measures: body measurements and progress photos (each behind its module;
 * a switch between them when both are on).
 *
 * Measurements: a chart of one metric (the latest value and its date, a range
 * picker, the metric tabs and, for body weight, the goal range as a band),
 * then every measurement, newest first. All from the phone's database.
 *
 * Body weight is MacroTracker's (its `weights` table) and comes through the
 * same pluggable source the statistics use (`StatsSourcesProvider`); until
 * that's wired up, the Weight tab says where weight is logged.
 */
export function MeasuresScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { colors } = useTheme();
  const sources = useStatsSources();
  const today = localDateOf(useNow(useIsFocused(), 60_000));
  const [picked, setMetric] = useState<MetricKey | null>(null);
  const [range, setRange] = useState<Range>('3m');
  const [tab, setTab] = useState<Tab>('measurements');
  const weight: WeightSource | null = useMemo(
    () =>
      sources === NO_SOURCES
        ? null
        : { entries: sources.bodyWeights.map((b) => ({ date: b.date, kg: b.weight_kg })) },
    [sources],
  );
  const measurements = snap?.measurements;
  const stamps = snap?.stamps.fit_body_measurements;
  const dated = useMemo(
    () => (measurements ? measurementsByDate(measurements, stamps) : []),
    [measurements, stamps],
  );
  if (!live || !snap?.loaded) return <Loading title="Measures" />;

  // Until one is picked: the first measurement that has values.
  const metric = picked ?? MEASURES.find((m) => dated.some((r) => r[m.key] !== null))?.key ?? 'bf_percent';
  const u = { unit: snap.prefs.unit, length: snap.prefs.length };
  const chart = chartView({
    metric,
    range,
    today,
    measurements: dated,
    weight,
    units: u,
    goalWeightKg: snap.prefs.goalWeightKg,
  });
  const edit = (date?: string) =>
    router.push(date ? { pathname: '/measures/edit', params: { date } } : '/measures/edit');
  const bodyOn = moduleOn(snap.prefs, 'body');
  const photosOn = moduleOn(snap.prefs, 'photos');
  const shown: Tab = !photosOn ? 'measurements' : !bodyOn ? 'photos' : tab;

  return (
    <StackPage title="Measures">
      {bodyOn && photosOn ? (
        <View style={{ marginBottom: space.m }}>
          <Segmented name="Show" options={TABS} labels={TAB_LABEL} value={shown} onChange={setTab} />
        </View>
      ) : null}
      {shown === 'photos' ? (
        <PhotosSection rows={snap.photos} today={today} />
      ) : (
        <>
          <Card>
            <View style={styles.pad}>
              <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                {chart.metric.label.toUpperCase()}
              </Text>
              {chart.latest ? (
                <View
                  accessible
                  accessibilityLabel={`Latest ${chart.metric.label}: ${chart.latest.text}, ${chart.latest.date}`}
                >
                  <Text style={[typography.largeTitle, { color: colors.label }]}>{chart.latest.text}</Text>
                  <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                    {dayLabel(chart.latest.date, today)}
                  </Text>
                </View>
              ) : null}
              {chart.empty === 'no_source' ? (
                <Body secondary>
                  Body weight is logged in MacroTracker. It shows here once MacroTracker’s weigh-ins reach
                  this phone.
                </Body>
              ) : chart.empty === 'no_values' ? (
                <Body secondary>No {chart.metric.label.toLowerCase()} measurements yet.</Body>
              ) : (
                <>
                  <Segmented
                    name="Range"
                    options={RANGES}
                    labels={RANGE_LABEL}
                    value={range}
                    onChange={setRange}
                  />
                  <MeasureChart chart={chart} />
                  {chart.goal ? (
                    <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                      The band is your goal range.
                    </Text>
                  ) : null}
                </>
              )}
            </View>
          </Card>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
            {METRICS.map((m) => {
              const on = m.key === metric;
              return (
                <Pressable
                  key={m.key}
                  accessibilityRole="tab"
                  accessibilityLabel={`Metric: ${m.label}`}
                  accessibilityState={{ selected: on }}
                  onPress={() => setMetric(m.key)}
                  style={[styles.tab, { backgroundColor: on ? colors.label : colors.fill }]}
                >
                  <Text
                    style={[
                      typography.footnote,
                      { color: on ? colors.secondaryGroupedBackground : colors.label },
                    ]}
                  >
                    {m.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={{ marginTop: space.m }}>
            <Button title="Add measurement" onPress={() => edit()} />
          </View>

          <SectionHeader>History</SectionHeader>
          <Card>
            {dated.length === 0 ? (
              <View style={styles.pad}>
                <Body secondary>No measurements yet.</Body>
              </View>
            ) : (
              dated.map((r, i) => (
                <View key={r.id}>
                  {i > 0 ? <Divider /> : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit the measurement on ${r.date}`}
                    onPress={() => edit(r.date)}
                    style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
                  >
                    <Text style={[typography.body, { color: colors.label }]}>{dayLabel(r.date, today)}</Text>
                    <Text style={[typography.footnote, { color: colors.secondaryLabel }]} numberOfLines={2}>
                      {summaryLine(r, u)}
                    </Text>
                  </Pressable>
                </View>
              ))
            )}
          </Card>
        </>
      )}
    </StackPage>
  );
}

const TABS = ['measurements', 'photos'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { measurements: 'Measurements', photos: 'Photos' };

const styles = StyleSheet.create({
  pad: { padding: space.l, gap: space.m },
  tabs: { gap: space.s, paddingVertical: space.m },
  tab: {
    minHeight: layout.minTouch - 12,
    paddingHorizontal: space.m,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  row: { minHeight: layout.minTouch, paddingVertical: space.m, paddingHorizontal: space.l, gap: 2 },
});
