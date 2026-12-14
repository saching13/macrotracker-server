import { layout, space, typography } from '@macrotracker/design-tokens';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { Segmented } from '../../stats/ui/charts';
import { useTheme } from '../../theme';
import { Body, Button, Card, SectionHeader } from '../../ui';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { ActionSheet, type SheetAction } from '../../workout/ui/sheet';
import { WEEKDAY, slotTitle } from '../planned';
import * as se from '../schedule-editor';

/** Which slot the routine picker is choosing for. */
type Picking =
  { kind: 'weekday'; day: number } | { kind: 'rotation'; index: number } | { kind: 'add' } | null;

/**
 * The schedule editor: a weekly plan (a routine or rest on each day, with a
 * Monday or Sunday week start) or a rotation (A/B/C… days in order, rest days
 * included), and whether it's in use. Saving writes `fit_schedule` locally;
 * it syncs like any other edit.
 */
export function ScheduleScreen() {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap?.loaded) return <Loading title="Schedule" />;
  return <Editor live={live} snap={snap} />;
}

function Editor({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const router = useRouter();
  const { colors } = useTheme();
  const [draft, setDraft] = useState(() =>
    se.draftFrom(se.scheduleToEdit(snap.schedule, snap.schedules, snap.stamps.fit_schedule), randomUUID()),
  );
  const [picking, setPicking] = useState<Picking>(null);
  const [dayMenu, setDayMenu] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = () => {
    setError(null);
    let writes;
    try {
      writes = se.scheduleWrites(draft, snap.schedules, snap.routines);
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

  const choose = (routineId: string | null) => {
    if (!picking) return;
    if (picking.kind === 'weekday') setDraft((d) => se.setWeekday(d, picking.day, routineId));
    else if (picking.kind === 'rotation') setDraft((d) => se.setRotationDay(d, picking.index, routineId));
    else setDraft((d) => se.addRotationDay(d, routineId));
  };
  const routineActions: SheetAction[] = picking
    ? [
        ...snap.routines.map((r) => ({ key: r.id, label: r.title, onPress: () => choose(r.id) })),
        { key: 'rest', label: 'Rest day', onPress: () => choose(null) },
      ]
    : [];
  const dayActions: SheetAction[] =
    dayMenu === null
      ? []
      : [
          {
            label: 'Change routine',
            afterClose: true,
            onPress: () => setPicking({ kind: 'rotation', index: dayMenu }),
          },
          {
            label: 'Move up',
            disabled: dayMenu === 0,
            onPress: () => setDraft((d) => se.moveRotationDay(d, dayMenu, -1)),
          },
          {
            label: 'Move down',
            disabled: dayMenu === draft.rotation.length - 1,
            onPress: () => setDraft((d) => se.moveRotationDay(d, dayMenu, 1)),
          },
          {
            label: 'Remove day',
            tone: 'danger',
            onPress: () => setDraft((d) => se.removeRotationDay(d, dayMenu)),
          },
        ];

  const row = (key: string, label: string, value: string, onPress: () => void, i: number) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
        { opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Text style={[typography.body, { color: colors.label, width: 64 }]}>{label}</Text>
      <Text
        style={[typography.body, { flex: 1, color: value === 'Rest' ? colors.secondaryLabel : colors.label }]}
        numberOfLines={1}
      >
        {value}
      </Text>
    </Pressable>
  );

  return (
    <StackPage title="Schedule">
      <Card>
        <View style={styles.row}>
          <Text style={[typography.body, { color: colors.label, flex: 1 }]}>Use this schedule</Text>
          <Switch
            accessibilityLabel="Use this schedule"
            value={draft.active}
            onValueChange={(v) => setDraft((d) => se.setActive(d, v))}
          />
        </View>
      </Card>

      <SectionHeader>Type</SectionHeader>
      <Segmented
        name="Schedule type"
        options={['weekly', 'rotation'] as const}
        value={draft.mode}
        onChange={(m) => setDraft((d) => se.setMode(d, m))}
      />
      <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
        {draft.mode === 'weekly'
          ? 'The same routine on the same weekday each week.'
          : 'Routines in order, one day each; the next one is due the day after the last one you did.'}
      </Text>

      <SectionHeader>Week starts on</SectionHeader>
      <Segmented
        name="Week starts on"
        options={['mon', 'sun'] as const}
        labels={{ mon: 'Monday', sun: 'Sunday' }}
        value={draft.week_start}
        onChange={(w) => setDraft((d) => se.setWeekStart(d, w))}
      />

      {draft.mode === 'weekly' ? (
        <>
          <SectionHeader>Week</SectionHeader>
          <Card>
            {se
              .weekdayOrder(draft.week_start)
              .map((day, i) =>
                row(
                  `d${day}`,
                  WEEKDAY[day]!,
                  slotTitle(draft.weekly[day] ?? null, snap.routines),
                  () => setPicking({ kind: 'weekday', day }),
                  i,
                ),
              )}
          </Card>
        </>
      ) : (
        <>
          <SectionHeader>Rotation</SectionHeader>
          <Card>
            {draft.rotation.length === 0 ? (
              <View style={{ padding: space.l }}>
                <Body secondary>No days yet. Add the routines in the order you do them.</Body>
              </View>
            ) : (
              draft.rotation.map((r, i) =>
                row(`r${i}`, `Day ${i + 1}`, slotTitle(r, snap.routines), () => setDayMenu(i), i),
              )
            )}
          </Card>
          <View style={{ marginTop: space.m }}>
            <Button
              title="Add day"
              tone="tonal"
              disabled={draft.rotation.length >= se.MAX_ROTATION_DAYS}
              onPress={() => setPicking({ kind: 'add' })}
            />
          </View>
        </>
      )}

      {snap.routines.length === 0 ? (
        <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
          Make a routine first: a schedule plans your routines.
        </Text>
      ) : null}
      {error ? (
        <Text style={[typography.footnote, styles.hint, { color: colors.danger }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: space.xl }}>
        <Button title="Save schedule" disabled={busy} onPress={save} />
      </View>

      <ActionSheet
        visible={picking !== null}
        onClose={() => setPicking(null)}
        title={
          picking?.kind === 'weekday'
            ? WEEKDAY[picking.day]
            : picking?.kind === 'rotation'
              ? `Day ${picking.index + 1}`
              : 'Add a day'
        }
        actions={routineActions}
      />
      <ActionSheet
        visible={dayMenu !== null}
        onClose={() => setDayMenu(null)}
        title={dayMenu === null ? '' : `Day ${dayMenu + 1}`}
        actions={dayActions}
      />
    </StackPage>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
  hint: { marginTop: space.s, marginHorizontal: space.l },
});
