import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, radius, space, typography } from '@macrotracker/design-tokens';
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
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '../../theme';
import { loaderFor, plateLine } from '../../settings/gyms';
import { RECORD_LABEL } from '../derive';
import { FIELDS } from '../fields';
import type { SetPatch } from '../session';
import type { WorkoutExerciseRow, WorkoutSetRow } from '../types';
import { usePendingEdit } from './number-cell';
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
  onSetActions: (setId: string) => void;
  onStopwatch?: (setId: string) => void;
  /** Null hides "+ Add set" (at the set limit). */
  onAddSet: (() => void) | null;
  onWarmups?: () => void;
  onMenu: () => void;
  onPinnedNote?: (note: string | null) => void;
  /** The active gym and the exercise's equipment: each set shows how to load it ("20 + 2×(20, 5) kg"). */
  gym?: Gym | null;
  equipment?: Equipment | null;
}

/** A card per exercise: its pinned note (edited in place), set rows, and add set / warm-ups. */
export function ExerciseCard(p: ExerciseCardProps) {
  const { colors, scheme } = useTheme();
  const [effort, setEffort] = useState<Effort>(() => (p.sets.some((s) => s.rir !== null) ? 'rir' : 'rpe'));
  const [note, setNote] = useState(p.pinnedNote ?? '');
  const [editingNote, setEditingNote] = useState(false);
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
  let n = 0;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.secondaryGroupedBackground },
        p.superset ? { borderLeftWidth: 4, borderLeftColor: colors.kcal } : null,
      ]}
      accessibilityLabel={`${p.title} exercise`}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          {p.superset ? (
            <Text style={[typography.caption, { color: colors.kcal, fontWeight: '600' }]}>{p.superset}</Text>
          ) : null}
          <Text accessibilityRole="header" style={[typography.headline, { color: colors.label }]}>
            {p.title}
          </Text>
          {p.substitutedFor ? (
            <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
              Instead of {p.substitutedFor}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${p.title} options`}
          onPress={p.onMenu}
          hitSlop={8}
          style={styles.icon}
        >
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.label} />
        </Pressable>
      </View>

      {p.onPinnedNote ? (
        <TextInput
          accessibilityLabel={`${p.title} pinned note`}
          value={note}
          placeholder="Pinned note (seat height, grip…)"
          placeholderTextColor={colors.tertiaryLabel}
          keyboardAppearance={scheme}
          onFocus={() => setEditingNote(true)}
          onChangeText={setNote}
          onBlur={() => {
            setEditingNote(false);
            commitNote();
          }}
          style={[
            typography.footnote,
            styles.note,
            { color: colors.label, backgroundColor: colors.tertiaryFill },
          ]}
        />
      ) : null}

      {p.sessionPrs.length ? (
        <View style={styles.sessionPr}>
          <Ionicons name="trophy" size={14} color={colors.fat} />
          <Text style={[typography.footnote, { color: colors.label }]}>
            {p.sessionPrs.map((k) => RECORD_LABEL[k]).join(', ')}
          </Text>
        </View>
      ) : null}

      <View style={styles.columns}>
        <Text style={[typography.caption, styles.colSet, { color: colors.secondaryLabel }]}>SET</Text>
        <Text style={[typography.caption, { flex: 1, color: colors.secondaryLabel }]}>PREVIOUS</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Log ${effort === 'rpe' ? 'RIR' : 'RPE'} instead`}
          onPress={() => setEffort(effort === 'rpe' ? 'rir' : 'rpe')}
          hitSlop={6}
        >
          <Text style={[typography.caption, { color: colors.kcal, fontWeight: '600' }]}>
            {effort === 'rpe' ? 'RPE' : 'RIR'} ⇄
          </Text>
        </Pressable>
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
            stopwatch={p.stopwatch?.setId === s.id ? { running: true, elapsedS: p.stopwatch.elapsedS } : null}
            onChange={(patch) => p.onSetChange(s.id, patch)}
            {...(p.onToggleSet ? { onToggle: () => p.onToggleSet?.(s.id) } : {})}
            onActions={() => p.onSetActions(s.id)}
            {...(p.onStopwatch ? { onStopwatch: () => p.onStopwatch?.(s.id) } : {})}
          />
        );
      })}

      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !p.onAddSet }}
          disabled={!p.onAddSet}
          onPress={p.onAddSet ?? undefined}
          style={[styles.footerButton, { backgroundColor: colors.fill, opacity: p.onAddSet ? 1 : 0.4 }]}
        >
          <Text style={[typography.body, { color: colors.label, fontWeight: '600' }]}>+ Add set</Text>
        </Pressable>
        {weighted && p.onWarmups ? (
          <Pressable
            accessibilityRole="button"
            onPress={p.onWarmups}
            style={[styles.footerButton, { backgroundColor: colors.tertiaryFill }]}
          >
            <Text style={[typography.body, { color: colors.label }]}>Warm-up sets</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    overflow: 'hidden',
    paddingVertical: space.m,
    marginBottom: space.m,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.l,
    gap: space.s,
  },
  icon: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: {
    marginHorizontal: space.l,
    marginBottom: space.s,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderRadius: radius.control,
  },
  sessionPr: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.l,
    marginBottom: space.s,
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    paddingHorizontal: space.m,
    marginBottom: space.xs,
  },
  colSet: {
    width: 28,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: space.s,
    paddingHorizontal: space.l,
    marginTop: space.s,
  },
  footerButton: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
