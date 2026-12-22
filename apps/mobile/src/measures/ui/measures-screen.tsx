import {
  AppText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  Segmented,
  closeOpenSwipe,
  useAppTheme,
  usePageBottomInset,
} from '@macrotracker/native-ui';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';
import { NO_SOURCES } from '../../stats/data';
import { useStatsSources } from '../../stats/use-stats';
import { type LiveSnapshot, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';
import { entryLabel } from '../label';
import {
  MEASURES,
  METRICS,
  type MetricKey,
  RANGES,
  RANGE_LABEL,
  type Range,
  type WeightSource,
  chartView,
  latestValues,
  measurementsByDate,
} from '../measures';
import { MeasureChart } from './measure-chart';

/**
 * Measurements: one of them charted (picked from a menu, or by tapping it in
 * the list below), then every one with its latest value. All from the phone's
 * database.
 */
export function MeasuresScreen() {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  const on = !!snap?.loaded && moduleOn(snap.prefs, 'body');
  return (
    <>
      <Stack.Screen options={{ title: 'Measurements' }} />
      <HeaderActions
        actions={[
          { icon: 'add', label: 'Add Entry', disabled: !on, onPress: () => router.push('/measures/edit') },
        ]}
      />
      {!snap?.loaded ? <Loading /> : on ? <Measurements snap={snap} /> : <TurnedOff />}
    </>
  );
}

function TurnedOff() {
  const router = useRouter();
  return (
    <Page>
      <Section>
        <View style={styles.text}>
          <AppText>Measurements are off.</AppText>
          <AppText variant="subheadline" color="secondaryLabel">
            Turn on Body under Show in App in Settings to see and add them. Nothing you logged was deleted.
          </AppText>
        </View>
        <ListRow title="Open Settings" tone="tint" onPress={() => router.push('/settings')} />
      </Section>
    </Page>
  );
}

/**
 * Body weight is MacroTracker's (its `weights` table) and comes through the
 * same pluggable source the statistics use (`StatsSourcesProvider`); until
 * that's wired up, Weight says where weight is logged.
 */
function Measurements({ snap }: { snap: LiveSnapshot }) {
  const router = useRouter();
  const { colors } = useAppTheme();
  const bottom = usePageBottomInset();
  const sources = useStatsSources();
  const today = localDateOf(useNow(useIsFocused(), 60_000));
  const [picked, setPicked] = useState<MetricKey | null>(null);
  const [range, setRange] = useState<Range>('3m');
  const weight: WeightSource | null = useMemo(
    () =>
      sources === NO_SOURCES
        ? null
        : { entries: sources.bodyWeights.map((b) => ({ date: b.date, kg: b.weight_kg })) },
    [sources],
  );
  const stamps = snap.stamps.fit_body_measurements;
  const dated = useMemo(() => measurementsByDate(snap.measurements, stamps), [snap.measurements, stamps]);

  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const latest = useRef<ComponentRef<typeof View>>(null);
  // The page's offset at the top: on iOS it's negative, by the height of the
  // bar over the page. The first drag starts there; before one, it's there still.
  const top = useRef<number | null>(null);
  const [jumps, setJumps] = useState(0);
  // Screen readers follow to the chart, once it's the new measurement's.
  useEffect(() => {
    if (jumps > 0 && latest.current) AccessibilityInfo.sendAccessibilityEvent(latest.current, 'focus');
  }, [jumps]);
  const showAbove = (key: MetricKey) => {
    setPicked(key);
    setJumps((n) => n + 1);
    if (top.current !== null) scroll.current?.scrollTo({ y: top.current, animated: true });
  };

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
  const { label } = chart.metric;
  const day = chart.latest ? entryLabel(chart.latest.date, today) : '';
  const none =
    chart.empty === 'no_source'
      ? 'Body weight is logged in MacroTracker. It shows here once MacroTracker’s weigh-ins reach this phone.'
      : `No ${label.toLowerCase()} measurements yet.`;

  return (
    <ScrollView
      ref={scroll}
      testID="measures-page"
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={[styles.page, { paddingBottom: bottom + 32 }]}
      contentInsetAdjustmentBehavior="automatic"
      // Without it iOS won't scroll to a negative offset, and the bar would cover the chart.
      scrollToOverflowEnabled
      onScrollBeginDrag={(e) => {
        top.current ??= e.nativeEvent.contentOffset.y;
        closeOpenSwipe();
      }}
    >
      <Section>
        <PickerRow
          title="Measurement"
          testID="measure-metric"
          value={metric}
          choices={METRICS.map((m) => ({ value: m.key, label: m.label }))}
          onChange={setPicked}
        />
        <View style={styles.chart}>
          <View
            ref={latest}
            accessible
            accessibilityLabel={chart.latest ? `Latest ${label}: ${chart.latest.text}, ${day}` : none}
          >
            {chart.latest ? (
              <>
                <AppText variant="largeTitle" style={styles.figures}>
                  {chart.latest.text}
                </AppText>
                <AppText variant="subheadline" color="secondaryLabel">
                  {day}
                </AppText>
              </>
            ) : (
              <AppText color="secondaryLabel">{none}</AppText>
            )}
          </View>
          {chart.empty ? null : (
            <>
              <Segmented
                name="Range"
                options={RANGES.map((r) => ({ value: r, label: RANGE_LABEL[r] }))}
                value={range}
                onChange={setRange}
              />
              <MeasureChart chart={chart} />
              {chart.goal ? (
                <AppText variant="footnote" color="secondaryLabel">
                  The band is your goal range.
                </AppText>
              ) : null}
            </>
          )}
        </View>
      </Section>
      <Section>
        <ListRow
          title="All Entries"
          value={String(dated.length)}
          onPress={() => router.push('/measures/entries')}
        />
      </Section>
      <Section title="Latest">
        {latestValues({ today, measurements: dated, weight, units: u }).map((v) => (
          <ListRow
            key={v.key}
            title={v.label}
            value={v.text ?? 'None'}
            selected={v.key === metric}
            onPress={() => showAbove(v.key)}
          />
        ))}
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 24 },
  text: { padding: 16, gap: 4 },
  chart: { padding: 16, gap: 16 },
  figures: { fontVariant: ['tabular-nums'] },
});
