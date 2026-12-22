import {
  ErrorText,
  FieldRow,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { isStatDate } from '@macrotracker/shared';
import { randomUUID } from 'expo-crypto';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUnsavedChanges } from '../../navigation/unsaved';
import { type LiveSnapshot, type LiveWorkout, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { useDeleteEntry } from '../delete';
import {
  MEASURES,
  type MeasureKey,
  measurementWrites,
  measurementsByDate,
  parseValues,
  unitLabel,
  valueText,
} from '../measures';

/**
 * Adds or edits a day's measurements (one entry per date: saving a date that
 * already has one changes it), as a sheet with Cancel and Save. Values are
 * typed in the user's units.
 */
export function MeasureEditScreen({ date }: { date: string | null }) {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  if (live && snap?.loaded) return <Editor key={date} live={live} snap={snap} date={date} />;
  return (
    <>
      <Stack.Screen options={{ title: 'Measurements' }} />
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
      <HeaderActions actions={[{ label: 'Save', prominent: true, disabled: true }]} />
      <Loading />
    </>
  );
}

const rowOn = (snap: LiveSnapshot, date: string) =>
  measurementsByDate(snap.measurements, snap.stamps.fit_body_measurements).find((r) => r.date === date);

function Editor({ live, snap, date: asked }: { live: LiveWorkout; snap: LiveSnapshot; date: string | null }) {
  const router = useRouter();
  const { colors, scheme } = useAppTheme();
  const insets = useSafeAreaInsets();
  // The entry when editing began (no row: a new one), and the text it was
  // shown as: fields left as shown keep their stored value. The units too: a
  // setting synced in must not change what the typed numbers mean.
  const [base] = useState(() => {
    const day = asked && isStatDate(asked) ? asked : localDateOf(Date.now());
    const row = asked ? rowOn(snap, asked) : undefined;
    const u = { unit: snap.prefs.unit, length: snap.prefs.length };
    const texts: Partial<Record<MeasureKey, string>> = Object.fromEntries(
      MEASURES.map((m) => [m.key, valueText(m.kind, row?.[m.key] ?? null, u)]),
    );
    return { day, row, texts, u };
  });
  const { row, u } = base;
  const [date, setDate] = useState(base.day);
  const [texts, setTexts] = useState(base.texts);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { remove, error: deleteError } = useDeleteEntry();
  const leave = useUnsavedChanges(
    date !== base.day || MEASURES.some((m) => texts[m.key] !== base.texts[m.key]),
  );

  // Not while this screen's own save or delete is what removes it.
  const gone = !!row && !busy && !rowOn(snap, row.date);
  const day = date.trim();
  const fills = day !== row?.date && !!rowOn(snap, day);

  const save = async () => {
    // The message shows at the bottom of the screen, where the keyboard would cover it.
    Keyboard.dismiss();
    setError(null);
    setBusy(true);
    try {
      const now = live.getSnapshot();
      // As stored now: a sync may have changed the fields not touched here.
      const stored = row && (rowOn(now, row.date) ?? row);
      await live.save(
        measurementWrites({
          date: day,
          values: parseValues(texts, u, stored && { row: stored, texts: base.texts }),
          rows: now.measurements,
          changedAt: now.stamps.fit_body_measurements,
          newId: randomUUID,
          from: row?.date,
          merge: day !== row?.date,
        }),
      );
      leave(() => router.back());
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const deleteEntry = async (on: string) => {
    setError(null);
    setBusy(true);
    if (await remove(on)) leave(() => router.back());
    else setBusy(false);
  };

  const problem = gone ? 'This entry was deleted.' : (error ?? deleteError);
  return (
    <>
      <Stack.Screen options={{ title: row ? 'Edit Entry' : 'New Entry' }} />
      <HeaderActions
        placement="left"
        actions={[{ label: 'Cancel', disabled: busy, onPress: () => router.back() }]}
      />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: busy || gone, onPress: () => void save() }]}
      />
      <View style={styles.screen}>
        <Page>
          <Section
            footer={
              fills
                ? 'That date already has an entry. Saving updates it, and fields left empty keep its values.'
                : undefined
            }
          >
            <FieldRow
              title="Date"
              testID="measure-date"
              value={date}
              placeholder="YYYY-MM-DD"
              keyboardType="numbers-and-punctuation"
              keyboardAppearance={scheme}
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(t) => {
                setError(null);
                setDate(t);
              }}
            />
          </Section>
          <Section footer="Fill in only what you measured.">
            {MEASURES.map((m) => (
              <FieldRow
                key={m.key}
                title={`${m.label} (${unitLabel(m.kind, u)})`}
                testID={`measure-${m.key}`}
                value={texts[m.key] ?? ''}
                placeholder="None"
                keyboardType="decimal-pad"
                keyboardAppearance={scheme}
                onChangeText={(t) => {
                  setError(null);
                  setTexts((x) => ({ ...x, [m.key]: t }));
                }}
              />
            ))}
          </Section>
          {row && !gone ? (
            <Section>
              <ListRow
                title="Delete Entry"
                tone="destructive"
                disabled={busy}
                onPress={() => void deleteEntry(row.date)}
              />
            </Section>
          ) : null}
          {problem ? <View style={styles.room} /> : null}
        </Page>
        {problem ? (
          // Over the page, so it's seen from anywhere in the form.
          <View
            pointerEvents="none"
            style={[
              styles.problem,
              {
                bottom: insets.bottom + 8,
                backgroundColor: colors.secondaryGroupedBackground,
                borderColor: colors.separator,
              },
            ]}
          >
            <ErrorText>{problem}</ErrorText>
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  room: { height: 40 },
  problem: {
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
