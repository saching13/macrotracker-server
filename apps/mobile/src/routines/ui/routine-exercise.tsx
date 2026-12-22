import { apple } from '@macrotracker/design-tokens';
import {
  AppText,
  Icon,
  ListRow,
  Menu,
  type MenuItem,
  PickerRow,
  RowContent,
  Section,
  SwipeRow,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import {
  type DistanceUnit,
  type ExerciseType,
  PROGRESSION_RULES,
  type Progression,
  type ProgressionRule,
  type WeightUnit,
  units,
} from '@macrotracker/shared';
import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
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
import { DASH_WIDTH, useSetColumns, valueColumns } from '../../workout/ui/set-columns';
import { type RoutineSetPatch, withRule } from '../editor';

export const RULE_NAME: Record<ProgressionRule, string> = {
  linear: 'Linear',
  greyskull: 'GreySkull',
  double: 'Double',
  triple: 'Triple',
  time: 'Time',
};

const RULES = [
  { value: 'off' as const, label: 'Off' },
  ...PROGRESSION_RULES.map((r) => ({ value: r, label: RULE_NAME[r] })),
];

export interface RoutineSetRowProps {
  set: RoutineSetRow;
  /** The working-set number shown for normal sets. */
  number: number;
  exerciseType: ExerciseType;
  unit: WeightUnit;
  distanceUnit: DistanceUnit;
  onChange: (patch: RoutineSetPatch) => void;
  /** The number's menu: set type, delete. */
  menu: readonly MenuItem[];
  /** Swiping the row left. */
  onDelete: () => void;
}

/** One planned set: type · weight · rep range (lowest–highest) · distance · time, by the exercise's kind. */
export function RoutineSetRow(p: RoutineSetRowProps) {
  const { colors } = useAppTheme();
  const { width, textScale } = useSetColumns({
    type: p.exerciseType,
    check: false,
    stopwatch: false,
    repRange: true,
  });
  const { set, exerciseType: type, unit, distanceUnit: dist } = p;
  const fields = FIELDS[type];
  const name = set.type === 'normal' ? `Set ${p.number}` : `${SET_TYPE_NAME[set.type]} set`;
  const badge = set.type === 'normal' ? String(p.number) : SET_TYPE_LABEL[set.type];
  const badgeColor = set.type === 'normal' ? 'label' : set.type === 'failure' ? 'red' : 'secondaryLabel';
  const badRange = set.reps_min !== null && set.reps_max !== null && set.reps_min > set.reps_max;
  const reps = (key: 'reps_min' | 'reps_max', label: string, placeholder: string) => (
    <NumberCell
      label={`${name} ${label}`}
      width={width('reps')}
      textScale={textScale}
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
    <SwipeRow action="Delete" accessibilityLabel={`Delete ${name.toLowerCase()}`} onAction={p.onDelete}>
      <View
        style={[styles.set, { backgroundColor: colors.secondaryGroupedBackground }]}
        testID={`routine-set-${set.id}`}
      >
        <View style={styles.setLine}>
          <Menu items={p.menu} accessibilityLabel={`${name} options`}>
            <View style={[styles.badge, { width: width('set') }]}>
              <AppText color={badgeColor} maxFontSizeMultiplier={textScale}>
                {badge}
              </AppText>
            </View>
          </Menu>
          <View style={styles.spacer} />
          {fields.includes('weight') ? (
            <NumberCell
              label={`${name} weight (${units.massLabel(unit)})`}
              width={width('weight')}
              textScale={textScale}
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
              <AppText
                color={badRange ? 'red' : 'secondaryLabel'}
                maxFontSizeMultiplier={1}
                style={styles.dash}
              >
                –
              </AppText>
              {reps('reps_max', 'reps to', 'max')}
            </View>
          ) : null}
          {fields.includes('distance') ? (
            <NumberCell
              label={`${name} distance (${distanceUnit(type, dist)})`}
              width={width('distance')}
              textScale={textScale}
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
              width={width('duration')}
              textScale={textScale}
              value={set.duration_s === null ? '' : clock(set.duration_s)}
              placeholder="0:00"
              onCommit={(t) => {
                const v = readCell(t, parseClock);
                if (v === undefined) return false;
                p.onChange({ duration_s: v === null ? null : Math.round(v) });
              }}
            />
          ) : null}
        </View>
        {badRange ? (
          <AppText variant="caption" color="red" accessibilityRole="alert" style={styles.badRange}>
            The lowest reps are above the highest.
          </AppText>
        ) : null}
      </View>
    </SwipeRow>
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
  menu: readonly MenuItem[];
  setMenu: (setId: string) => readonly MenuItem[];
  onSetChange: (setId: string, patch: RoutineSetPatch) => void;
  onDeleteSet: (setId: string) => void;
  /** Null at the set limit. */
  onAddSet: (() => void) | null;
  onChange: (patch: Partial<Pick<RoutineExerciseRow, 'rest_seconds' | 'notes' | 'progression'>>) => void;
  onRemoveBackup: (exerciseId: string) => void;
}

/** A section per exercise: its set table and Add Set, then rest, note, backups and progression as rows. */
export function RoutineExerciseCard(p: RoutineExerciseCardProps) {
  const { colors, scheme } = useAppTheme();
  const { width, textScale } = useSetColumns({
    type: p.type,
    check: false,
    stopwatch: false,
    repRange: true,
  });
  const [note, setNote] = useState(p.exercise.notes ?? '');
  const [editingNote, setEditingNote] = useState(false);
  useEffect(() => {
    if (!editingNote) setNote(p.exercise.notes ?? '');
  }, [p.exercise.notes, editingNote]);
  const commitNote = () => {
    if (note.trim() !== (p.exercise.notes ?? '')) p.onChange({ notes: note.trim() || null });
  };
  // The editor's Save commits a note still being typed.
  usePendingEdit(commitNote);
  let n = 0;
  const prog = p.exercise.progression;
  const setProg = (next: Progression | null) => p.onChange({ progression: next });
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
            </View>
            <Menu items={p.menu} accessibilityLabel={`${p.title} options`}>
              <View style={styles.icon}>
                <Icon name="more" color={colors.secondaryLabel} />
              </View>
            </Menu>
          </View>

          <View style={styles.columns}>
            <Heading textScale={textScale} width={width('set')}>
              Set
            </Heading>
            <View style={styles.spacer} />
            {valueColumns(p.type, p.unit, p.distanceUnit).map((c) => (
              <Heading
                key={c.key}
                textScale={textScale}
                width={c.key === 'reps' ? width('reps') * 2 + DASH_WIDTH : width(c.key)}
              >
                {c.heading}
              </Heading>
            ))}
          </View>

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
                menu={p.setMenu(s.id)}
                onDelete={() => p.onDeleteSet(s.id)}
              />
            );
          })}
        </View>
        <ListRow title="Add Set" tone="tint" disabled={!p.onAddSet} onPress={() => p.onAddSet?.()} />

        <NumberRow title="Rest">
          <NumberCell
            label={`${p.title} rest`}
            width={72}
            keyboardType="numbers-and-punctuation"
            value={p.exercise.rest_seconds === null ? '' : clock(p.exercise.rest_seconds)}
            placeholder={clock(p.defaultRestSeconds)}
            onCommit={(t) => {
              const v = readCell(t, parseClock);
              if (v === undefined || (v !== null && v > 24 * 3600)) return false;
              p.onChange({ rest_seconds: v === null ? null : Math.round(v) });
            }}
          />
        </NumberRow>
        <TextInput
          accessibilityLabel={`${p.title} note`}
          value={note}
          placeholder="Note"
          maxLength={4000}
          placeholderTextColor={colors.tertiaryLabel}
          keyboardAppearance={scheme}
          multiline
          submitBehavior="blurAndSubmit"
          onFocus={() => setEditingNote(true)}
          onChangeText={setNote}
          onBlur={() => {
            setEditingNote(false);
            commitNote();
          }}
          style={[apple.text.body, styles.note, { color: colors.label }]}
        />
        {p.backups.map((b) => (
          <View key={b.id} style={styles.backup}>
            <View style={styles.spacer}>
              <RowContent title={b.title} subtitle="Backup" />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove backup ${b.title}`}
              onPress={() => p.onRemoveBackup(b.id)}
              style={styles.icon}
            >
              <Icon name="remove" color={colors.red} />
            </Pressable>
          </View>
        ))}
        <PickerRow
          title="Progression"
          testID={`progression-${p.exercise.id}`}
          value={prog?.rule ?? 'off'}
          choices={RULES}
          onChange={(rule) => setProg(withRule(prog, rule === 'off' ? null : rule, p.unit))}
        />
        {prog ? (
          <NumberRow title="Increase By" unit={prog.increment_unit}>
            <NumberCell
              label={`${p.title} increment (${prog.increment_unit})`}
              value={trimNumber(prog.increment)}
              onCommit={(t) => {
                const v = parseNumber(t);
                if (v === null || v <= 0 || v > 1000) return false;
                setProg({ ...prog, increment: v });
              }}
            />
          </NumberRow>
        ) : null}
        {prog ? (
          <NumberRow title="Deload After" unit={prog.stall_limit === 1 ? 'miss' : 'misses'}>
            <NumberCell
              label={`${p.title} misses before a deload`}
              keyboardType="number-pad"
              value={String(prog.stall_limit)}
              onCommit={(t) => {
                const v = parseNumber(t);
                if (v === null || v < 1 || v > 20) return false;
                setProg({ ...prog, stall_limit: Math.round(v) });
              }}
            />
          </NumberRow>
        ) : null}
        {prog ? (
          <NumberRow title="Deload By" unit="%">
            <NumberCell
              label={`${p.title} deload percent`}
              value={trimNumber(prog.deload_percent)}
              onCommit={(t) => {
                const v = parseNumber(t);
                if (v === null || v > 50) return false;
                setProg({ ...prog, deload_percent: v });
              }}
            />
          </NumberRow>
        ) : null}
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

/** A row with a number field at its end, and the number's unit. */
function NumberRow({ title, unit, children }: { title: string; unit?: string; children: ReactNode }) {
  const field = (
    <View style={styles.number}>
      {children}
      {unit ? <AppText color="secondaryLabel">{unit}</AppText> : null}
    </View>
  );
  return useLargeText() ? (
    <View>
      <RowContent title={title} />
      <View style={styles.under}>{field}</View>
    </View>
  ) : (
    <RowContent title={title} accessory={field} />
  );
}

const styles = StyleSheet.create({
  body: { paddingTop: 10, paddingBottom: 4 },
  header: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: 16, paddingRight: 6 },
  names: { flex: 1, gap: 1, paddingTop: 4 },
  icon: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  spacer: { flex: 1 },
  // The padding and gap of the set rows below, so the headings line up.
  columns: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 16 },
  heading: { textAlign: 'center' },
  set: { paddingLeft: 10, paddingRight: 16 },
  setLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  badge: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  range: { flexDirection: 'row', alignItems: 'center' },
  dash: { width: DASH_WIDTH, textAlign: 'center' },
  badRange: { textAlign: 'right', paddingBottom: 6 },
  // The line height would push the typed text off center on iOS.
  note: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 11, lineHeight: undefined },
  backup: { flexDirection: 'row', alignItems: 'center', paddingRight: 6 },
  under: { alignItems: 'flex-start', paddingHorizontal: 16, paddingBottom: 10 },
  number: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
