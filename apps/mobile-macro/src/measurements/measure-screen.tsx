import {
  AppText,
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Page,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { body, isStatDate } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MetricsView } from '../data/body';
import { useMetrics } from '../data/body-hooks';
import { useActions } from '../data/provider';
import { messageOf } from '../log/logging';
import { Closable } from '../log/notes';
import { useMeasuredDay } from '../navigation/routes';
import { useUnsavedChanges } from '../navigation/unsaved';
import { localDate } from '../time';
import { useAnnounce } from '../ui/announce';
import { DataNotice } from '../ui/data-notice';
import { DateRow } from '../ui/date-row';
import { useToday } from '../ui/today';
import { type MetricUnit, useMetricUnits } from './units';

/** Log Measurements: a day's values, one field for each measurement that's shown. */
export function MeasureScreen() {
  const metrics = useMetrics();
  if (!metrics) {
    return (
      <Closable>
        <DataNotice />
      </Closable>
    );
  }
  return <Form metrics={metrics} />;
}

/** What someone typed, with the unit it was typed in: a change of units that syncs in must not change its meaning. */
type Typed = Readonly<Record<string, { text: string; u: MetricUnit }>>;

function Form({ metrics: { visible, series } }: { metrics: MetricsView }) {
  const router = useRouter();
  const today = useToday();
  const asked = useMeasuredDay();
  const unitOf = useMetricUnits();
  const { saveMeasurements } = useActions();
  // Null follows today, so a sheet left open past midnight logs to the new day.
  const [chosen, setChosen] = useState(asked && isStatDate(asked) && asked <= today ? asked : null);
  const date = chosen ?? today;
  const [typed, setTyped] = useState<Typed>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  const stored = (key: string) => series[key]!.find((p) => p.date === date)?.value ?? null;
  const storedText = (key: string, u: MetricUnit) => {
    const value = stored(key);
    return value === null ? '' : u.field(value);
  };
  const metrics = body.METRICS.filter(
    // One hidden on another device meanwhile keeps its field while something's typed in it.
    (m) => m.kind !== 'ratio' && (visible.includes(m.key) || m.key in typed),
  );
  const measured = metrics.some((m) => stored(m.key) !== null);
  // Only fields that differ from what's stored: the rest keep their exact values.
  const changes = metrics.flatMap((metric) => {
    const field = typed[metric.key];
    if (!field || field.text.trim() === storedText(metric.key, field.u)) return [];
    const read = field.text.trim() === '' ? null : field.u.parse(field.text);
    return [{ metric, u: field.u, read }];
  });
  const unreadable = changes.some((c) => c.read?.ok === false);
  const leave = useUnsavedChanges(changes.length > 0 && !busy);
  useAnnounce(error);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/body'));
  const type = (key: string, text: string, u: MetricUnit) => {
    setError(null);
    setTyped((now) => ({ ...now, [key]: { text, u } }));
    // Changing what a day already has is about that day, also after midnight.
    if (measured) setChosen(date);
  };
  const save = async () => {
    // A second tap can come before the first one's change is drawn.
    if (saving.current || changes.length === 0 || unreadable) return;
    // The message shows at the bottom of the sheet, where the keyboard would cover it.
    Keyboard.dismiss();
    const values: Record<string, number | null> = {};
    for (const { metric, u, read } of changes) {
      const value = read?.ok ? read.value : null;
      const { min, max } = body.METRIC_RANGE[metric.kind];
      if (value !== null && (value < min || value > max)) {
        setError(u.rangeText);
        return;
      }
      values[metric.key] = value;
    }
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await saveMeasurements(chosen ?? localDate(new Date()), values);
      leave(close);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
      saving.current = false;
    }
  };

  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', disabled: busy, onPress: close }]} />
      <HeaderActions
        actions={[
          {
            label: 'Save',
            prominent: true,
            disabled: busy || changes.length === 0 || unreadable,
            onPress: () => void save(),
          },
        ]}
      />
      <View style={styles.screen}>
        <Page>
          <Section
            footer={
              metrics.length === 0
                ? undefined
                : measured
                  ? 'These are this day’s measurements. Clear one to remove it.'
                  : 'Fill in only what you measured.'
            }
          >
            <DateRow
              date={date}
              today={today}
              onChange={(to) => {
                // The picker can report the day it was just given, which nobody chose.
                if (to === date) return;
                setError(null);
                setChosen(to);
                // An emptied field was about the other day: here it would remove a value nobody saw.
                setTyped((now) => Object.fromEntries(Object.entries(now).filter(([, f]) => f.text.trim())));
              }}
            />
          </Section>
          {metrics.length === 0 ? (
            <Section footer="No measurements are shown, so there’s nothing to fill in.">
              <ListRow
                title="Choose Measurements"
                tone="tint"
                onPress={() => router.navigate('/measurements-shown', { withAnchor: true })}
              />
            </Section>
          ) : null}
          {body.GROUPS.map((group) => {
            const list = metrics.filter((m) => m.group === group.key);
            return list.length === 0 ? null : (
              <Section key={group.key} title={group.label}>
                {list.map((m) => {
                  const u = typed[m.key]?.u ?? unitOf(m);
                  const read = changes.find((c) => c.metric === m)?.read;
                  const last = body.pointOnOrBefore(series[m.key]!, date);
                  return (
                    <Field
                      key={m.key}
                      metric={m}
                      unit={u.unit}
                      value={typed[m.key]?.text ?? storedText(m.key, u)}
                      placeholder={last ? u.field(last.value) : 'None'}
                      problem={read?.ok === false ? read.reason : null}
                      onChange={(text) => type(m.key, text, u)}
                    />
                  );
                })}
              </Section>
            );
          })}
          {error ? <View style={styles.room} /> : null}
        </Page>
        {error ? <Problem text={error} /> : null}
      </View>
    </>
  );
}

/** One measurement: its number, and under it where to measure or why the number can't be read. */
function Field({
  metric,
  unit,
  value,
  placeholder,
  problem,
  onChange,
}: {
  metric: body.Metric;
  unit: string;
  value: string;
  placeholder: string;
  problem: string | null;
  onChange: (text: string) => void;
}) {
  const { scheme } = useAppTheme();
  return (
    <View>
      <FieldRow
        testID={`measure-${metric.key}`}
        title={`${metric.label} (${unit})`}
        accessibilityHint={metric.tip ?? undefined}
        value={value}
        placeholder={placeholder}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        keyboardAppearance={scheme}
      />
      {metric.tip ? (
        // A screen reader has it with the field.
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <AppText variant="footnote" color="secondaryLabel" style={styles.under}>
            {metric.tip}
          </AppText>
        </View>
      ) : null}
      {problem ? (
        <View style={styles.problem}>
          <ErrorText>{problem}</ErrorText>
        </View>
      ) : null}
    </View>
  );
}

/** Why it couldn't be saved, over the page, so it's seen from anywhere in a long form. */
function Problem({ text }: { text: string }) {
  const { colors } = useAppTheme();
  const { bottom } = useSafeAreaInsets();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.floating,
        {
          bottom: bottom + 8,
          backgroundColor: colors.secondaryGroupedBackground,
          borderColor: colors.separator,
        },
      ]}
    >
      <ErrorText>{text}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  room: { height: 40 },
  under: { paddingHorizontal: 16, paddingBottom: 10 },
  problem: { paddingBottom: 10 },
  floating: {
    position: 'absolute',
    left: 16,
    right: 16,
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
});
