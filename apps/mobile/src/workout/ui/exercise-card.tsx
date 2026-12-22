import { AppText, Icon, ListRow, Menu, type MenuItem, Section, useAppTheme } from '@macrotracker/native-ui';
import { apple } from '@macrotracker/design-tokens';
import type {
  DistanceUnit,
  Equipment,
  ExerciseType,
  Gym,
  PreviousSet,
  RecordKind,
  WeightUnit,
} from '@macrotracker/shared';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { loaderFor, plateLine } from '../../settings/gyms';
import { RECORD_LABEL } from '../derive';
import { FIELDS, clock, setSummary } from '../fields';
import type { SetPatch } from '../session';
import type { WorkoutExerciseRow, WorkoutSetRow } from '../types';
import { usePendingEdit } from './number-cell';
import { STOPWATCH_WIDTH, useSetColumns, valueColumns } from './set-columns';
import { type Effort, SetRow } from './set-row';

export interface ExerciseCardProps {
  exercise: WorkoutExerciseRow;
  title: string;
  type: ExerciseType;
  /** In position order. */
  sets: WorkoutSetRow[];
  unit: WeightUnit;
  distanceUnit: DistanceUnit;
  previous: ReadonlyMap<string, PreviousSet | null>;
  prsBySet: ReadonlyMap<string, RecordKind[]>;
  /** Session-wide records of this exercise (session volume). */
  sessionPrs: readonly RecordKind[];
  /** Shown and edited in place when `onPinnedNote` is given (the live session). */
  pinnedNote: string | null;
  /** "Superset A" when grouped; the card shows a colored edge. */
  superset: string | null;
  /** The planned exercise's title when this one is a backup. */
  substitutedFor: string | null;
  stopwatch: { setId: string; elapsedS: number } | null;
  onSetChange: (setId: string, patch: SetPatch) => void;
  /** ✓ on each set (the live session); left out when editing a past workout. */
  onToggleSet?: (setId: string) => void;
  setMenu: (setId: string) => readonly MenuItem[];
  onDeleteSet: (setId: string) => void;
  onStopwatch?: (setId: string) => void;
  /** Null turns Add Set off (at the set limit). */
  onAddSet: (() => void) | null;
  /** The exercise's menu; Add Note joins it when `onPinnedNote` is given. */
  menu: readonly MenuItem[];
  /** The rest after each set, shown beside the target. */
  restS?: number | null;
  /** Which effort is logged, when the screen keeps the choice; else the card does. */
  effort?: Effort;
  onEffort?: (e: Effort) => void;
  onPinnedNote?: (note: string | null) => void;
  /** The active gym and the exercise's equipment: each set shows how to load it ("20 + 2×(20, 5) kg"). */
  gym?: Gym | null;
  equipment?: Equipment | null;
}

/** The target every working set shares, with its reason; null when they differ or have none. */
function sharedTarget(p: Pick<ExerciseCardProps, 'sets' | 'type' | 'unit' | 'distanceUnit'>) {
  const of = (s: WorkoutSetRow) => {
    const v = { weight_kg: s.target_weight_kg, reps: s.target_reps, duration_s: null, distance_m: null };
    return { text: setSummary(v, p.type, p.unit, p.distanceUnit), reason: s.target_reason };
  };
  const working = p.sets.filter((s) => s.type !== 'warmup').map(of);
  const first = working[0];
  if (!first?.text) return null;
  return working.every((t) => t.text === first.text && t.reason === first.reason) ? first : null;
}

/** A section per exercise: its target and rest, note, set table and Add Set. */
export function ExerciseCard(p: ExerciseCardProps) {
  const { colors, scheme } = useAppTheme();
  const { width, textScale, previousBeside, endPadding } = useSetColumns({
    type: p.type,
    check: !!p.onToggleSet,
    stopwatch: !!p.onStopwatch,
  });
  const [ownEffort, setOwnEffort] = useState<Effort>(() =>
    p.sets.some((s) => s.rir !== null) ? 'rir' : 'rpe',
  );
  const effort = p.effort ?? ownEffort;
  const [note, setNote] = useState(p.pinnedNote ?? '');
  const [editingNote, setEditingNote] = useState(false);
  // Add Note was tapped: the field shows, with the keyboard, before there's a note.
  const [addingNote, setAddingNote] = useState(false);
  useEffect(() => {
    if (!editingNote) setNote(p.pinnedNote ?? '');
  }, [p.pinnedNote, editingNote]);
  const commitNote = () => {
    if (note.trim() !== (p.pinnedNote ?? '')) p.onPinnedNote?.(note.trim() || null);
  };
  usePendingEdit(commitNote);
  const weighted = FIELDS[p.type].includes('weight');
  const exerciseId = p.exercise.exercise_id;
  const loader = useMemo(
    () => (weighted && p.equipment ? loaderFor(p.gym, { id: exerciseId, equipment: p.equipment }) : null),
    [weighted, p.gym, p.equipment, exerciseId],
  );
  const target = sharedTarget(p);
  const plan = [target ? `Target ${target.text}` : null, p.restS ? `Rest ${clock(p.restS)}` : null].filter(
    (x) => x !== null,
  );
  const hasNote = !!p.onPinnedNote && (!!p.pinnedNote || addingNote || editingNote);
  const items: readonly MenuItem[] =
    p.onPinnedNote && !hasNote
      ? [{ key: 'note', title: 'Add Note', icon: 'note', onPress: () => setAddingNote(true) }, ...p.menu]
      : p.menu;
  let n = 0;

  return (
    <View accessibilityLabel={`${p.title} exercise`}>
      <Section>
        <View style={styles.body}>
          <View style={styles.header}>
            <View style={styles.names}>
              {p.superset ? (
                <AppText variant="footnote" color="tintText">
                  {p.superset}
                </AppText>
              ) : null}
              <AppText variant="headline" accessibilityRole="header">
                {p.title}
              </AppText>
              {p.substitutedFor ? (
                <AppText variant="footnote" color="secondaryLabel">
                  {`Instead of ${p.substitutedFor}`}
                </AppText>
              ) : null}
              {plan.length ? (
                <AppText variant="footnote" color="secondaryLabel">
                  {plan.join(' · ')}
                </AppText>
              ) : null}
              {target?.reason ? (
                <AppText variant="footnote" color="secondaryLabel">
                  {target.reason}
                </AppText>
              ) : null}
            </View>
            <Menu items={items} accessibilityLabel={`${p.title} options`}>
              <View style={styles.more}>
                <Icon name="more" color={colors.secondaryLabel} />
              </View>
            </Menu>
          </View>

          {hasNote ? (
            <TextInput
              accessibilityLabel={`${p.title} pinned note`}
              value={note}
              placeholder="Seat height, grip…"
              placeholderTextColor={colors.tertiaryLabel}
              keyboardAppearance={scheme}
              autoFocus={addingNote}
              multiline
              submitBehavior="blurAndSubmit"
              onFocus={() => setEditingNote(true)}
              onChangeText={setNote}
              onBlur={() => {
                setEditingNote(false);
                setAddingNote(false);
                commitNote();
              }}
              style={[apple.text.footnote, styles.note, { color: colors.label }]}
            />
          ) : null}

          {p.sessionPrs.length ? (
            <View style={styles.sessionPr}>
              <Icon name="trophy" size={14} color={colors.yellow} />
              <AppText variant="footnote">{p.sessionPrs.map((k) => RECORD_LABEL[k]).join(', ')}</AppText>
            </View>
          ) : null}

          <View style={[styles.columns, { paddingRight: endPadding }]}>
            <Heading width={width('set')} textScale={textScale}>
              Set
            </Heading>
            <AppText variant="caption" color="secondaryLabel" style={styles.previous} numberOfLines={1}>
              {previousBeside ? 'Previous' : ''}
            </AppText>
            {valueColumns(p.type, p.unit, p.distanceUnit).map((c) => (
              <Heading
                key={c.key}
                textScale={textScale}
                // Room for the stopwatch button beside the time.
                width={width(c.key) + (c.key === 'duration' && p.onStopwatch ? STOPWATCH_WIDTH : 0)}
              >
                {c.heading}
              </Heading>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Log ${effort === 'rpe' ? 'RIR' : 'RPE'} instead`}
              onPress={() => {
                const next = effort === 'rpe' ? 'rir' : 'rpe';
                setOwnEffort(next);
                p.onEffort?.(next);
              }}
              hitSlop={{ top: 14, bottom: 8 }}
              style={{ width: width('effort') }}
            >
              <AppText
                variant="caption"
                color="tintText"
                style={styles.heading}
                maxFontSizeMultiplier={textScale}
              >
                {effort === 'rpe' ? 'RPE' : 'RIR'}
              </AppText>
            </Pressable>
            {p.onToggleSet ? <View style={{ width: width('check') }} /> : null}
          </View>

          {p.sets.map((s) => {
            if (s.type === 'normal') n++;
            return (
              <SetRow
                key={s.id}
                set={s}
                number={s.type === 'normal' ? n : 0}
                exerciseType={p.type}
                unit={p.unit}
                distanceUnit={p.distanceUnit}
                previous={p.previous.get(s.id) ?? null}
                pr={(p.prsBySet.get(s.id)?.length ?? 0) > 0}
                plates={plateLine(loader, s.weight_kg ?? s.target_weight_kg)}
                effort={effort}
                showTarget={!target || s.type === 'warmup'}
                stopwatch={
                  p.stopwatch?.setId === s.id ? { running: true, elapsedS: p.stopwatch.elapsedS } : null
                }
                onChange={(patch) => p.onSetChange(s.id, patch)}
                {...(p.onToggleSet ? { onToggle: () => p.onToggleSet?.(s.id) } : {})}
                menu={p.setMenu(s.id)}
                onDelete={() => p.onDeleteSet(s.id)}
                {...(p.onStopwatch ? { onStopwatch: () => p.onStopwatch?.(s.id) } : {})}
              />
            );
          })}
        </View>
        <ListRow title="Add Set" tone="tint" disabled={!p.onAddSet} onPress={() => p.onAddSet?.()} />
      </Section>
    </View>
  );
}

function Heading({ width, textScale, children }: { width: number; textScale: number; children: string }) {
  return (
    <AppText
      variant="caption"
      color="secondaryLabel"
      numberOfLines={1}
      maxFontSizeMultiplier={textScale}
      style={[styles.heading, { width }]}
    >
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: 10, paddingBottom: 4 },
  header: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: 16, paddingRight: 6 },
  names: { flex: 1, gap: 1, paddingTop: 4 },
  more: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  note: { marginHorizontal: 16, minHeight: 44, paddingVertical: 8 },
  sessionPr: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingTop: 4 },
  // The rows' own padding and gap (set-row.tsx), so the headings line up.
  columns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    marginTop: 10,
  },
  heading: { textAlign: 'center' },
  previous: { flex: 1 },
});
