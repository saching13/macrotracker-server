import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, radius, space, typography } from '@macrotracker/design-tokens';
import {
  type DistanceUnit,
  type ExerciseType,
  PROGRESSION_RULES,
  type Progression,
  type ProgressionRule,
  type WeightUnit,
  units,
} from '@macrotracker/shared';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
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
  readCell,
  trimNumber,
  weightText,
} from '../../workout/fields';
import type { RoutineExerciseRow, RoutineSetRow } from '../../workout/types';
import { NumberCell, usePendingEdit } from '../../workout/ui/number-cell';
import { type RoutineSetPatch, withRule } from '../editor';

export const RULE_NAME: Record<ProgressionRule, string> = {
  linear: 'Linear',
  greyskull: 'GreySkull',
  double: 'Double',
  triple: 'Triple',
  time: 'Time',
};

export interface RoutineSetRowProps {
  set: RoutineSetRow;
  /** The working-set number shown for normal sets. */
  number: number;
  exerciseType: ExerciseType;
  unit: WeightUnit;
  distanceUnit: DistanceUnit;
  onChange: (patch: RoutineSetPatch) => void;
  /** Set type, delete. */
  onActions: () => void;
}

/** One planned set: type · weight · rep range (min–max) · time · distance, by the exercise's kind. */
export function RoutineSetRow(p: RoutineSetRowProps) {
  const { colors } = useTheme();
  const { set, exerciseType: type, unit, distanceUnit: dist } = p;
  const fields = FIELDS[type];
  const name = set.type === 'normal' ? `Set ${p.number}` : `${SET_TYPE_NAME[set.type]} set`;
  const badge = set.type === 'normal' ? String(p.number) : SET_TYPE_LABEL[set.type];
  const badRange = set.reps_min !== null && set.reps_max !== null && set.reps_min > set.reps_max;
  const reps = (key: 'reps_min' | 'reps_max', label: string, placeholder: string) => (
    <NumberCell
      label={`${name} ${label}`}
      width={44}
      keyboardType="number-pad"
      value={set[key] === null ? '' : String(set[key])}
      placeholder={placeholder}
      onCommit={(t) => {
        const v = readCell(t, parseNumber);
        if (v === undefined) return false;
        p.onChange({ [key]: v === null ? null : Math.round(v) });
      }}
    />
  );
  return (
    <View style={styles.row} testID={`routine-set-${set.id}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} options`}
        onPress={p.onActions}
        style={styles.badge}
        hitSlop={6}
      >
        <Text
          style={[
            typography.body,
            { color: set.type === 'normal' ? colors.label : colors.weight, fontWeight: '700' },
          ]}
        >
          {badge}
        </Text>
      </Pressable>
      {fields.includes('weight') ? (
        <NumberCell
          label={`${name} weight (${units.massLabel(unit)})`}
          value={set.weight_kg === null ? '' : weightText(set.weight_kg, unit)}
          placeholder={units.massLabel(unit)}
          onCommit={(t) => {
            const v = readCell(t, parseNumber);
            if (v === undefined) return false;
            p.onChange({ weight_kg: v === null ? null : units.displayToKg(v, unit) });
          }}
        />
      ) : null}
      {fields.includes('reps') ? (
        <View style={styles.range}>
          {reps('reps_min', 'reps from', 'min')}
          <Text style={[typography.body, { color: badRange ? colors.danger : colors.secondaryLabel }]}>
            –
          </Text>
          {reps('reps_max', 'reps to', 'max')}
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>reps</Text>
        </View>
      ) : null}
      {fields.includes('distance') ? (
        <NumberCell
          label={`${name} distance (${distanceUnit(type, dist)})`}
          value={set.distance_m === null ? '' : metersToField(set.distance_m, type, dist)}
          placeholder={distanceUnit(type, dist)}
          onCommit={(t) => {
            const v = readCell(t, parseNumber);
            if (v === undefined) return false;
            p.onChange({ distance_m: v === null ? null : fieldToMeters(v, type, dist) });
          }}
        />
      ) : null}
      {fields.includes('duration') ? (
        <NumberCell
          label={`${name} time`}
          value={set.duration_s === null ? '' : clock(set.duration_s)}
          placeholder="0:00"
          onCommit={(t) => {
            const v = readCell(t, parseClock);
            if (v === undefined) return false;
            p.onChange({ duration_s: v === null ? null : Math.round(v) });
          }}
        />
      ) : null}
      {badRange ? (
        <Text accessibilityRole="alert" style={[typography.caption, { color: colors.danger }]}>
          min &gt; max
        </Text>
      ) : null}
    </View>
  );
}

export interface RoutineExerciseCardProps {
  exercise: RoutineExerciseRow;
  title: string;
  type: ExerciseType;
  /** In position order. */
  sets: RoutineSetRow[];
  unit: WeightUnit;
  distanceUnit: DistanceUnit;
  superset: string | null;
  /** Backup exercises, by id, with titles. */
  backups: { id: string; title: string }[];
  defaultRestSeconds: number;
  onMenu: () => void;
  onSetChange: (setId: string, patch: RoutineSetPatch) => void;
  onSetActions: (setId: string) => void;
  /** Null at the set limit. */
  onAddSet: (() => void) | null;
  onChange: (patch: Partial<Pick<RoutineExerciseRow, 'rest_seconds' | 'notes' | 'progression'>>) => void;
  onRemoveBackup: (exerciseId: string) => void;
}

/** A routine exercise: its sets, rest, notes, backups and progression rule. */
export function RoutineExerciseCard(p: RoutineExerciseCardProps) {
  const { colors, scheme } = useTheme();
  const [notes, setNotes] = useState(p.exercise.notes ?? '');
  const [editingNotes, setEditingNotes] = useState(false);
  useEffect(() => {
    if (!editingNotes) setNotes(p.exercise.notes ?? '');
  }, [p.exercise.notes, editingNotes]);
  const commitNotes = () => {
    if (notes.trim() !== (p.exercise.notes ?? '')) p.onChange({ notes: notes.trim() || null });
  };
  // The editor's Save commits notes still being typed.
  usePendingEdit(commitNotes);
  let n = 0;
  const prog = p.exercise.progression;
  const setProg = (next: Progression | null) => p.onChange({ progression: next });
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

      {p.backups.length ? (
        <View style={styles.chips}>
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>Backups:</Text>
          {p.backups.map((b) => (
            <Pressable
              key={b.id}
              accessibilityRole="button"
              accessibilityLabel={`Remove backup ${b.title}`}
              onPress={() => p.onRemoveBackup(b.id)}
              style={[styles.chip, { backgroundColor: colors.fill }]}
            >
              <Text style={[typography.footnote, { color: colors.label }]}>{b.title} ×</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <TextInput
        accessibilityLabel={`${p.title} notes`}
        value={notes}
        placeholder="Notes"
        maxLength={4000}
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        onFocus={() => setEditingNotes(true)}
        onChangeText={setNotes}
        onBlur={() => {
          setEditingNotes(false);
          commitNotes();
        }}
        style={[
          typography.footnote,
          styles.note,
          { color: colors.label, backgroundColor: colors.tertiaryFill },
        ]}
      />

      {p.sets.map((s) => {
        if (s.type === 'normal') n++;
        return (
          <RoutineSetRow
            key={s.id}
            set={s}
            number={s.type === 'normal' ? n : 0}
            exerciseType={p.type}
            unit={p.unit}
            distanceUnit={p.distanceUnit}
            onChange={(patch) => p.onSetChange(s.id, patch)}
            onActions={() => p.onSetActions(s.id)}
          />
        );
      })}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !p.onAddSet }}
        disabled={!p.onAddSet}
        onPress={p.onAddSet ?? undefined}
        style={[styles.addSet, { backgroundColor: colors.fill, opacity: p.onAddSet ? 1 : 0.4 }]}
      >
        <Text style={[typography.body, { color: colors.label, fontWeight: '600' }]}>+ Add set</Text>
      </Pressable>

      <View style={styles.line}>
        <Text style={[typography.footnote, { color: colors.secondaryLabel, flex: 1 }]}>
          Rest after each set
        </Text>
        <NumberCell
          label={`${p.title} rest`}
          width={64}
          keyboardType="numbers-and-punctuation"
          value={p.exercise.rest_seconds === null ? '' : clock(p.exercise.rest_seconds)}
          placeholder={clock(p.defaultRestSeconds)}
          onCommit={(t) => {
            const v = readCell(t, parseClock);
            if (v === undefined || (v !== null && v > 24 * 3600)) return false;
            p.onChange({ rest_seconds: v === null ? null : Math.round(v) });
          }}
        />
      </View>

      <Text
        style={[
          typography.footnote,
          { color: colors.secondaryLabel, marginHorizontal: space.l, marginTop: space.s },
        ]}
      >
        Progression
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rules}>
        {[null, ...PROGRESSION_RULES].map((rule) => {
          const on = (prog?.rule ?? null) === rule;
          return (
            <Pressable
              key={rule ?? 'off'}
              accessibilityRole="radio"
              accessibilityLabel={`${p.title} progression: ${rule ? RULE_NAME[rule] : 'Off'}`}
              accessibilityState={{ selected: on }}
              onPress={() => setProg(withRule(prog, rule, p.unit))}
              style={[styles.chip, { backgroundColor: on ? colors.label : colors.fill }]}
            >
              <Text
                style={[
                  typography.footnote,
                  { color: on ? colors.secondaryGroupedBackground : colors.label },
                ]}
              >
                {rule ? RULE_NAME[rule] : 'Off'}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {prog ? (
        <View style={styles.progression}>
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>+</Text>
          <NumberCell
            label={`${p.title} increment (${prog.increment_unit})`}
            value={trimNumber(prog.increment)}
            onCommit={(t) => {
              const v = parseNumber(t);
              if (v === null || v <= 0 || v > 1000) return false;
              setProg({ ...prog, increment: v });
            }}
          />
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
            {prog.increment_unit} · deload after
          </Text>
          <NumberCell
            label={`${p.title} misses before a deload`}
            width={40}
            keyboardType="number-pad"
            value={String(prog.stall_limit)}
            onCommit={(t) => {
              const v = parseNumber(t);
              if (v === null || v < 1 || v > 20) return false;
              setProg({ ...prog, stall_limit: Math.round(v) });
            }}
          />
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>misses, by</Text>
          <NumberCell
            label={`${p.title} deload percent`}
            width={44}
            value={trimNumber(prog.deload_percent)}
            onCommit={(t) => {
              const v = parseNumber(t);
              if (v === null || v > 50) return false;
              setProg({ ...prog, deload_percent: v });
            }}
          />
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>%</Text>
        </View>
      ) : null}
      {prog ? (
        <Text style={[typography.caption, { color: colors.tertiaryLabel, marginHorizontal: space.l }]}>
          Saved with the routine; targets from it arrive with the progression engine.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    overflow: 'hidden',
    paddingVertical: space.m,
    marginBottom: space.m,
    gap: space.xs,
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, gap: space.s },
  icon: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: {
    marginHorizontal: space.l,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderRadius: radius.control,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    paddingHorizontal: space.m,
    minHeight: layout.minTouch - 4,
  },
  badge: { width: 28, alignItems: 'center' },
  range: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  addSet: {
    marginHorizontal: space.l,
    marginTop: space.xs,
    minHeight: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    paddingHorizontal: space.l,
    marginTop: space.s,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.xs,
  },
  rules: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    paddingHorizontal: space.l,
    paddingVertical: space.xs,
  },
  chip: { paddingHorizontal: space.m, minHeight: 32, justifyContent: 'center', borderRadius: radius.pill },
  progression: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.l,
  },
});
