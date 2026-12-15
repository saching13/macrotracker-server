import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import {
  type DistanceUnit,
  type ExerciseType,
  type PreviousSet,
  type WeightUnit,
  units,
} from '@macrotracker/shared';
import { useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import {
  FIELDS,
  SET_TYPE_LABEL,
  SET_TYPE_NAME,
  clock,
  distanceUnit,
  fieldToMeters,
  metersToField,
  parseClock,
  parseNumber,
  parseRir,
  parseRpe,
  readCell,
  setSummary,
  trimNumber,
  weightText,
} from '../fields';
import type { SetPatch } from '../session';
import type { WorkoutSetRow } from '../types';
import { NumberCell, type PendingEdits, flushEdits } from './number-cell';

export type Effort = 'rpe' | 'rir';

export interface SetRowProps {
  set: WorkoutSetRow;
  /** The working-set number shown for normal sets (1, 2, 3…). */
  number: number;
  exerciseType: ExerciseType;
  unit: WeightUnit;
  /** Cardio distances: km or mi. */
  distanceUnit: DistanceUnit;
  previous: PreviousSet | null;
  /** The set holds a record (shown at once on ✓). */
  pr: boolean;
  /** How to load the set's weight at the active gym ("20 + 2×(20, 5) kg"), if it has plate math for it. */
  plates?: string | null;
  effort: Effort;
  /** For timed exercises: the stopwatch on this set, if running, and its elapsed seconds. */
  stopwatch?: { running: boolean; elapsedS: number } | null;
  onChange: (patch: SetPatch) => void;
  /** ✓ (the live session); without it the row has no check (editing a past workout). */
  onToggle?: () => void;
  /** Set type, copy, delete. */
  onActions: () => void;
  onStopwatch?: () => void;
}

/**
 * One set: type · Previous · the exercise's values · RPE/RIR · ✓, with the
 * target as the placeholder (and its reason underneath).
 */
export function SetRow(p: SetRowProps) {
  const { colors } = useTheme();
  const { set, exerciseType: type, unit, distanceUnit: dist } = p;
  // Typed values not committed yet; ✓ commits them before toggling.
  const edits = useRef<PendingEdits>(new Set()).current;
  const fields = FIELDS[type];
  const live = p.onToggle !== undefined;
  // Done sets are shaded in the live session; in a past workout every set is done.
  const done = live && set.completed_at !== null;
  const name = set.type === 'normal' ? `Set ${p.number}` : `${SET_TYPE_NAME[set.type]} set`;
  const badge = set.type === 'normal' ? String(p.number) : SET_TYPE_LABEL[set.type];
  const badgeColor =
    set.type === 'warmup'
      ? colors.fat
      : set.type === 'failure'
        ? colors.danger
        : set.type === 'normal'
          ? colors.label
          : colors.weight;
  const prev = p.previous ? setSummary(p.previous, type, unit, dist) : null;
  const target = setSummary(
    { weight_kg: set.target_weight_kg, reps: set.target_reps, duration_s: null, distance_m: null },
    type,
    unit,
  );
  const timed = fields.includes('duration');

  return (
    <View style={[styles.wrap, done && { backgroundColor: colors.tertiaryFill }]} testID={`set-${set.id}`}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name} options`}
          onPress={p.onActions}
          style={styles.badge}
          hitSlop={6}
        >
          <Text style={[typography.body, { color: badgeColor, fontWeight: '700' }]}>{badge}</Text>
        </Pressable>
        <Text
          style={[typography.footnote, styles.previous, { color: colors.secondaryLabel }]}
          numberOfLines={1}
          accessibilityLabel={`${name} previous: ${prev ?? 'none'}`}
        >
          {prev ?? '–'}
        </Text>
        {fields.includes('weight') ? (
          <NumberCell
            label={`${name} weight (${units.massLabel(unit)})`}
            testID="set-weight"
            value={set.weight_kg === null ? '' : weightText(set.weight_kg, unit)}
            placeholder={
              set.target_weight_kg !== null
                ? weightText(set.target_weight_kg, unit)
                : p.previous?.weight_kg != null
                  ? weightText(p.previous.weight_kg, unit)
                  : units.massLabel(unit)
            }
            done={done}
            edits={edits}
            onCommit={(t) => {
              const v = readCell(t, parseNumber);
              if (v === undefined) return false;
              p.onChange({ weight_kg: v === null ? null : units.displayToKg(v, unit) });
            }}
          />
        ) : null}
        {fields.includes('reps') ? (
          <NumberCell
            label={`${name} reps`}
            testID="set-reps"
            width={44}
            keyboardType="number-pad"
            value={set.reps === null ? '' : String(set.reps)}
            placeholder={
              set.target_reps !== null
                ? String(set.target_reps)
                : p.previous?.reps != null
                  ? String(p.previous.reps)
                  : 'reps'
            }
            done={done}
            edits={edits}
            onCommit={(t) => {
              const v = readCell(t, parseNumber);
              if (v === undefined) return false;
              p.onChange({ reps: v === null ? null : Math.round(v) });
            }}
          />
        ) : null}
        {fields.includes('distance') ? (
          <NumberCell
            label={`${name} distance (${distanceUnit(type, dist)})`}
            value={set.distance_m === null ? '' : metersToField(set.distance_m, type, dist)}
            placeholder={
              p.previous?.distance_m != null
                ? metersToField(p.previous.distance_m, type, dist)
                : distanceUnit(type, dist)
            }
            done={done}
            edits={edits}
            onCommit={(t) => {
              const v = readCell(t, parseNumber);
              if (v === undefined) return false;
              p.onChange({ distance_m: v === null ? null : fieldToMeters(v, type, dist) });
            }}
          />
        ) : null}
        {timed ? (
          p.stopwatch?.running ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${name} stop stopwatch`}
              onPress={p.onStopwatch}
              style={[styles.stopwatch, { backgroundColor: colors.fill }]}
            >
              <Text style={[typography.body, { color: colors.label, fontWeight: '600' }]}>
                {clock(p.stopwatch.elapsedS)}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.timed}>
              <NumberCell
                label={`${name} time`}
                value={set.duration_s === null ? '' : clock(set.duration_s)}
                placeholder={p.previous?.duration_s != null ? clock(p.previous.duration_s) : '0:00'}
                done={done}
                edits={edits}
                onCommit={(t) => {
                  const v = readCell(t, parseClock);
                  if (v === undefined) return false;
                  p.onChange({ duration_s: v === null ? null : Math.round(v) });
                }}
              />
              {!done && p.onStopwatch ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${name} start stopwatch`}
                  onPress={p.onStopwatch}
                  hitSlop={6}
                >
                  <Ionicons name="stopwatch-outline" size={22} color={colors.secondaryLabel} />
                </Pressable>
              ) : null}
            </View>
          )
        ) : null}
        <NumberCell
          label={`${name} ${p.effort === 'rpe' ? 'RPE' : 'RIR'}`}
          width={40}
          value={
            p.effort === 'rpe'
              ? set.rpe === null
                ? ''
                : trimNumber(set.rpe, 1)
              : set.rir === null
                ? ''
                : String(set.rir)
          }
          placeholder={p.effort === 'rpe' ? 'RPE' : 'RIR'}
          done={done}
          edits={edits}
          onCommit={(t) => {
            const v = readCell(t, p.effort === 'rpe' ? parseRpe : parseRir);
            if (v === undefined) return false;
            p.onChange(p.effort === 'rpe' ? { rpe: v } : { rir: v });
          }}
        />
        {p.onToggle ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: done }}
            accessibilityLabel={`Complete ${name.toLowerCase()}`}
            testID="set-complete"
            onPress={() => {
              flushEdits(edits);
              p.onToggle?.();
            }}
            style={[styles.check, { backgroundColor: done ? colors.carb : colors.fill }]}
          >
            <Ionicons name="checkmark" size={20} color={done ? '#fff' : colors.secondaryLabel} />
          </Pressable>
        ) : null}
      </View>
      {target || p.pr || p.plates ? (
        <View style={styles.meta}>
          {p.pr ? (
            <View style={[styles.pr, { backgroundColor: colors.fat }]} accessibilityLabel="Personal record">
              <Ionicons name="trophy" size={11} color="#000" />
              <Text style={[typography.caption, { color: '#000', fontWeight: '700' }]}>PR</Text>
            </View>
          ) : null}
          {target ? (
            <Text
              style={[typography.caption, { color: colors.secondaryLabel, flexShrink: 1 }]}
              numberOfLines={2}
            >
              Target {target}
              {set.target_reason ? ` · ${set.target_reason}` : ''}
            </Text>
          ) : null}
          {p.plates ? (
            <Text
              style={[typography.caption, { color: colors.secondaryLabel, flexShrink: 1 }]}
              numberOfLines={1}
              accessibilityLabel={`Load ${p.plates}`}
              testID="set-plates"
            >
              {target ? '· ' : ''}
              {p.plates}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: space.m,
    paddingVertical: space.xs,
    borderRadius: radius.control,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    minHeight: layout.minTouch - 4,
  },
  badge: {
    width: 28,
    alignItems: 'center',
  },
  previous: {
    flex: 1,
    minWidth: 48,
  },
  timed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  stopwatch: {
    minWidth: 82,
    minHeight: 36,
    borderRadius: radius.control - 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  check: {
    width: 40,
    height: 36,
    borderRadius: radius.control - 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    paddingLeft: 28 + space.s,
    paddingBottom: space.xs,
  },
  pr: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
  },
});
