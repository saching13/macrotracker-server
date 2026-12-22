import {
  ErrorText,
  HeaderActions,
  Icon,
  ListRow,
  Loading,
  Menu,
  type MenuItem,
  Page,
  PickerRow,
  RowContent,
  Section,
  Segmented,
  SwitchRow,
  rowLabel,
  useAppTheme,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useUnsavedChanges } from '../../navigation/unsaved';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { WEEKDAY, slotTitle } from '../planned';
import * as se from '../schedule-editor';

const MODES = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'rotation', label: 'Rotation' },
] as const;

const WEEK_STARTS = [
  { value: 'mon', label: 'Monday' },
  { value: 'sun', label: 'Sunday' },
] as const;

/** The choice for a day without a routine (routines are chosen by id). */
const REST = 'rest';

/**
 * The schedule editor: a weekly plan (a routine or rest on each day, with a
 * Monday or Sunday week start) or a rotation (A/B/C… days in order, rest days
 * included), and whether it's in use. Saving writes `fit_schedule` locally;
 * it syncs like any other edit.
 */
export function ScheduleScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  if (live && snap?.loaded) return <Editor live={live} snap={snap} />;
  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
      <Loading />
    </>
  );
}

function Editor({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const router = useRouter();
  // The schedule as it was when the sheet opened, to tell whether anything changed.
  const [base] = useState(() =>
    se.draftFrom(se.scheduleToEdit(snap.schedule, snap.schedules, snap.stamps.fit_schedule), randomUUID()),
  );
  const [draft, setDraft] = useState(base);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [busy, setBusy] = useState(false);
  const leave = useUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(base));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const now = live.getSnapshot();
      await live.save(se.scheduleWrites(draft, now.schedules, now.routines));
      leave(() => router.back());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setFailures((n) => n + 1);
      setBusy(false);
    }
  };

  const { routines } = snap;
  const choices = [...routines.map((r) => ({ value: r.id, label: r.title })), { value: REST, label: 'Rest' }];
  const routineOf = (choice: string) => (choice === REST ? null : choice);
  /** The routines and Rest as menu items, with the current one checked. */
  const routineItems = (onPick: (routineId: string | null) => void, current?: string | null): MenuItem[] =>
    choices.map((c) => ({
      key: `to-${c.value}`,
      title: c.label,
      checked: current === undefined ? undefined : routineOf(c.value) === current,
      onPress: () => onPick(routineOf(c.value)),
    }));
  const dayItems = (i: number, current: string | null): MenuItem[] => [
    {
      key: 'change',
      title: 'Change Routine',
      icon: 'swap',
      submenu: routineItems((r) => setDraft((d) => se.setRotationDay(d, i, r)), current),
    },
    {
      key: 'up',
      title: 'Move Up',
      icon: 'up',
      disabled: i === 0,
      onPress: () => setDraft((d) => se.moveRotationDay(d, i, -1)),
    },
    {
      key: 'down',
      title: 'Move Down',
      icon: 'down',
      disabled: i === draft.rotation.length - 1,
      onPress: () => setDraft((d) => se.moveRotationDay(d, i, 1)),
    },
    {
      key: 'remove',
      title: 'Remove Day',
      icon: 'trash',
      destructive: true,
      section: 1,
      onPress: () => setDraft((d) => se.removeRotationDay(d, i)),
    },
  ];
  const noRoutines =
    routines.length === 0 ? 'Make a routine first: a schedule plans your routines.' : undefined;

  return (
    <>
      <HeaderActions
        placement="left"
        actions={[{ label: 'Cancel', disabled: busy, onPress: () => router.back() }]}
      />
      <HeaderActions
        actions={[{ label: 'Save', prominent: true, disabled: busy, onPress: () => void save() }]}
      />
      {/* A new page after a failed save starts at the top, where the reason is. */}
      <Page key={failures}>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Section>
          <SwitchRow
            title="Use This Schedule"
            value={draft.active}
            onChange={(on) => setDraft((d) => se.setActive(d, on))}
          />
          <PickerRow
            title="Week Starts On"
            value={draft.week_start}
            choices={WEEK_STARTS}
            onChange={(w) => setDraft((d) => se.setWeekStart(d, w))}
          />
        </Section>

        <Section
          title="Type"
          footer={
            draft.mode === 'weekly'
              ? 'The same routine on the same weekday each week.'
              : 'Routines in order, one day each; the next one is due the day after the last one you did.'
          }
        >
          <View style={styles.type}>
            <Segmented
              name="Schedule type"
              options={MODES}
              value={draft.mode}
              onChange={(m) => setDraft((d) => se.setMode(d, m))}
            />
          </View>
        </Section>

        {draft.mode === 'weekly' ? (
          <Section title="Week" footer={noRoutines}>
            {se.weekdayOrder(draft.week_start).map((day) => {
              const id = draft.weekly[day] ?? null;
              const known = id === null || routines.some((r) => r.id === id);
              return (
                <PickerRow
                  key={day}
                  title={WEEKDAY[day]!}
                  value={known ? (id ?? REST) : null}
                  valueLabel={slotTitle(id, routines)}
                  choices={choices}
                  onChange={(c) => setDraft((d) => se.setWeekday(d, day, routineOf(c)))}
                />
              );
            })}
          </Section>
        ) : (
          <Section title="Rotation" footer={noRoutines}>
            {draft.rotation.length === 0 ? (
              <ListRow title="No days yet. Add the routines in the order you do them." />
            ) : null}
            {draft.rotation.map((id, i) => (
              <MenuRow
                key={i}
                title={`Day ${i + 1}`}
                value={slotTitle(id, routines)}
                items={dayItems(i, id)}
              />
            ))}
            {draft.rotation.length >= se.MAX_ROTATION_DAYS ? (
              <ListRow title="Add Day" tone="tint" disabled onPress={() => undefined} />
            ) : (
              <MenuRow
                title="Add Day"
                tone="tint"
                items={routineItems((r) => setDraft((d) => se.addRotationDay(d, r)))}
              />
            )}
          </Section>
        )}
      </Page>
    </>
  );
}

/** A row that opens a menu wherever it's tapped. The menu's trigger is given the row's width, to fill it. */
function MenuRow({
  title,
  value,
  tone,
  items,
}: {
  title: string;
  value?: string;
  tone?: 'tint';
  items: readonly MenuItem[];
}) {
  const { colors } = useAppTheme();
  const [width, setWidth] = useState<number>();
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Menu items={items} width={width} accessibilityLabel={rowLabel(title, value)}>
        <View style={styles.fill}>
          <RowContent
            title={title}
            value={value}
            tone={tone}
            accessory={tone ? undefined : <Icon name="more" size={18} color={colors.tertiaryLabel} />}
          />
        </View>
      </Menu>
    </View>
  );
}

const styles = StyleSheet.create({
  type: { padding: 12 },
  fill: { flex: 1 },
});
