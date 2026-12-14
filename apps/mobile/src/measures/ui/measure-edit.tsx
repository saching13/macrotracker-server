import { space, typography } from '@macrotracker/design-tokens';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Button, Field } from '../../ui';
import { type LiveSnapshot, type LiveWorkout, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { ActionSheet } from '../../workout/ui/sheet';
import {
  MEASURES,
  type MeasureKey,
  deleteDateWrites,
  measurementWrites,
  measurementsByDate,
  parseValues,
  unitLabel,
  valueText,
} from '../measures';

/**
 * Adds or edits the measurement for one date (one per date: saving a date
 * that already has one changes it). Values are typed in the user's units.
 */
export function MeasureEditScreen({ date }: { date: string | null }) {
  const { live, snap } = useLiveWorkout();
  const title = date ? 'Edit measurement' : 'New measurement';
  if (!live || !snap?.loaded) return <Loading title={title} />;
  return <Editor live={live} snap={snap} original={date} title={title} />;
}

function Editor({
  live,
  snap,
  original,
  title,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  original: string | null;
  title: string;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const u = { unit: snap.prefs.unit, length: snap.prefs.length };
  const dated = measurementsByDate(snap.measurements, snap.stamps.fit_body_measurements);
  const [date, setDate] = useState(() => original ?? localDateOf(Date.now()));
  // The row being edited and the text it was shown as: fields left as shown keep their stored value.
  const [shown] = useState(() => {
    const row = original ? dated.find((r) => r.date === original) : undefined;
    const texts: Partial<Record<MeasureKey, string>> = Object.fromEntries(
      MEASURES.map((m) => [m.key, valueText(m.kind, row?.[m.key] ?? null, u)]),
    );
    return { row, texts };
  });
  const [texts, setTexts] = useState(shown.texts);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const replaces = date !== original && dated.some((r) => r.date === date);

  const run = (make: () => Parameters<LiveWorkout['save']>[0]) => {
    setError(null);
    let writes;
    try {
      writes = make();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setBusy(true);
    live.save(writes).then(
      () => router.back(),
      (e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const save = () =>
    run(() =>
      measurementWrites({
        date: date.trim(),
        values: parseValues(texts, u, shown.row ? { row: shown.row, texts: shown.texts } : undefined),
        rows: snap.measurements,
        changedAt: snap.stamps.fit_body_measurements,
        newId: randomUUID,
        from: original,
        merge: date.trim() !== original,
      }),
    );

  return (
    <StackPage title={title}>
      <Field
        label="Date"
        testID="measure-date"
        value={date}
        onChangeText={setDate}
        placeholder="YYYY-MM-DD"
        autoCapitalize="none"
        autoCorrect={false}
      />
      {replaces ? (
        <Text style={[typography.footnote, { color: colors.secondaryLabel, marginTop: space.s }]}>
          That date already has a measurement; saving updates it, and fields left empty keep its values.
        </Text>
      ) : null}
      {MEASURES.map((m) => (
        <Field
          key={m.key}
          label={`${m.label} (${unitLabel(m.kind, u)})`}
          testID={`measure-${m.key}`}
          value={texts[m.key] ?? ''}
          onChangeText={(t) => setTexts((x) => ({ ...x, [m.key]: t }))}
          keyboardType="decimal-pad"
          placeholder="–"
        />
      ))}
      {error ? (
        <Text
          style={[typography.footnote, { color: colors.danger, marginTop: space.m }]}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: space.xl, gap: space.m }}>
        <Button title="Save" disabled={busy} onPress={save} />
        {original ? (
          <Button title="Delete measurement" tone="danger" disabled={busy} onPress={() => setConfirm(true)} />
        ) : null}
      </View>
      <ActionSheet
        visible={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete the measurement on ${original ?? ''}?`}
        actions={[
          {
            label: 'Delete measurement',
            tone: 'danger',
            onPress: () => run(() => deleteDateWrites(original!, snap.measurements)),
          },
        ]}
      />
    </StackPage>
  );
}
