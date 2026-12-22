import { AppText, Icon, Menu, type MenuItem, SwipeRow, useAppTheme } from '@macrotracker/native-ui';
import {
  type DistanceUnit,
  type ExerciseType,
  type PreviousSet,
  type WeightUnit,
  units,
} from '@macrotracker/shared';
import { useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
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
import { useSetColumns } from './set-columns';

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
  /** The number's menu: set type, copy, delete. */
  menu: readonly MenuItem[];
  /** Swiping the row left. */
  onDelete: () => void;
  /** The set's target and reason under it; not when the exercise's header has them. */
  showTarget: boolean;
  onStopwatch?: () => void;
}

/**
 * One set: type · Previous · the exercise's values · RPE/RIR · ✓, with the
 * target as the placeholder.
 */
export function SetRow(p: SetRowProps) {
  const { colors, hex } = useAppTheme();
  const { set, exerciseType: type, unit, distanceUnit: dist } = p;
  const { width, textScale, previousBeside, endPadding } = useSetColumns({
    type,
    check: !!p.onToggle,
    stopwatch: !!p.onStopwatch,
  });
  // Typed values not committed yet; ✓ commits them before toggling.
  const edits = useRef<PendingEdits>(new Set()).current;
  const fields = FIELDS[type];
  const live = p.onToggle !== undefined;
  // Done sets are shaded in the live session; in a past workout every set is done.
  const done = live && set.completed_at !== null;
  const name = set.type === 'normal' ? `Set ${p.number}` : `${SET_TYPE_NAME[set.type]} set`;
  const badge = set.type === 'normal' ? String(p.number) : SET_TYPE_LABEL[set.type];
  const badgeColor = set.type === 'normal' ? 'label' : set.type === 'failure' ? 'red' : 'secondaryLabel';
  const prev = p.previous ? setSummary(p.previous, type, unit, dist) : null;
  const target = setSummary(
    { weight_kg: set.target_weight_kg, reps: set.target_reps, duration_s: null, distance_m: null },
    type,
    unit,
  );
  const timed = fields.includes('duration');

  const meta = [
    previousBeside || prev === null ? null : `Previous ${prev}`,
    p.showTarget && target ? `Target ${target}${set.target_reason ? ` · ${set.target_reason}` : ''}` : null,
  ].filter((m) => m !== null);

  const row = (
    <View
      style={[styles.wrap, { paddingRight: endPadding, backgroundColor: colors.secondaryGroupedBackground }]}
      testID={`set-${set.id}`}
    >
      <View style={styles.row}>
        <Menu items={p.menu} accessibilityLabel={`${name} options`}>
          <View style={[styles.badge, { width: width('set') }]}>
            <AppText color={badgeColor} maxFontSizeMultiplier={textScale}>
              {badge}
            </AppText>
          </View>
        </Menu>
        {previousBeside ? (
          <AppText
            variant="footnote"
            color="secondaryLabel"
            style={styles.previous}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            maxFontSizeMultiplier={textScale}
            accessibilityLabel={`${name} previous: ${prev ?? 'none'}`}
          >
            {prev ?? '–'}
          </AppText>
        ) : (
          <View style={styles.previous} />
        )}
        {fields.includes('weight') ? (
          <NumberCell
            label={`${name} weight (${units.massLabel(unit)})`}
            testID="set-weight"
            width={width('weight')}
            textScale={textScale}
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
            width={width('reps')}
            textScale={textScale}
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
            width={width('distance')}
            textScale={textScale}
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
              <AppText style={styles.figures} maxFontSizeMultiplier={textScale}>
                {clock(p.stopwatch.elapsedS)}
              </AppText>
            </Pressable>
          ) : (
            <View style={styles.timed}>
              <NumberCell
                label={`${name} time`}
                width={width('duration')}
                textScale={textScale}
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
                  hitSlop={10}
                >
                  <Icon name="timer" size={22} color={colors.tint} />
                </Pressable>
              ) : null}
            </View>
          )
        ) : null}
        <NumberCell
          label={`${name} ${p.effort === 'rpe' ? 'RPE' : 'RIR'}`}
          width={width('effort')}
          textScale={textScale}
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
            style={styles.checkArea}
          >
            <View
              style={[
                styles.check,
                done
                  ? // The system's green at a quarter strength.
                    { borderColor: 'transparent', backgroundColor: `${hex.green}40` }
                  : { borderColor: colors.tertiaryLabel },
              ]}
            >
              {done ? <Icon name="check" size={15} color={colors.green} /> : null}
            </View>
          </Pressable>
        ) : null}
      </View>
      {meta.length || p.pr || p.plates ? (
        <View style={[styles.meta, { paddingLeft: width('set') + 6 }]}>
          {p.pr ? (
            <View
              accessible
              style={[styles.pr, { backgroundColor: colors.yellow }]}
              accessibilityLabel="Personal record"
            >
              <Icon name="trophy" size={11} color="#000" />
              <AppText variant="caption" style={styles.prText}>
                PR
              </AppText>
            </View>
          ) : null}
          {meta.map((m) => (
            <AppText key={m} variant="caption" color="secondaryLabel">
              {m}
            </AppText>
          ))}
          {p.plates ? (
            <AppText
              variant="caption"
              color="secondaryLabel"
              accessibilityLabel={`Load ${p.plates}`}
              testID="set-plates"
            >
              {p.plates}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
  return (
    <SwipeRow action="Delete" accessibilityLabel={`Delete ${name.toLowerCase()}`} onAction={p.onDelete}>
      {row}
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingLeft: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  badge: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  previous: { flex: 1 },
  timed: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stopwatch: {
    minWidth: 86,
    minHeight: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  figures: { fontVariant: ['tabular-nums'] },
  checkArea: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  check: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, paddingBottom: 6 },
  pr: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, borderRadius: 999 },
  prText: { color: '#000', fontWeight: '600' },
});
