import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, space, typography } from '@macrotracker/design-tokens';
import { units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Loading, StackPage } from '../stack-page';
import { Segmented } from '../stats/ui/charts';
import { Divider } from '../stats/ui/parts';
import { useTheme } from '../theme';
import { Button, Card, Field, SectionHeader } from '../ui';
import { clock } from '../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../workout/live';
import { useLiveWorkout } from '../workout/provider';
import { DEFAULT_REST_SECONDS, moduleOn } from '../workout/types';
import { ActionSheet, type SheetAction } from '../workout/ui/sheet';
import {
  FITNESS_MODULES,
  MODULE_LABEL,
  REST_CHOICES,
  STEP_CHOICES,
  WARMUP_PRESETS,
  type SettingsChange,
  goalText,
  parseGoal,
  settingsBase,
  settingsWriter,
  warmupPresetOf,
  weightUnitPatch,
} from './settings';
import { SettingsMore } from './more-sections';

/**
 * Fitness settings: units, the rounding step targets use, the default rest
 * and warm-up, the body-weight goal and which areas of the app are on. Each
 * change writes the account's `fit_settings` row at once (it syncs to the
 * web and other phones). Then the account, sync, import and export, and
 * About (`SettingsMore`).
 */
export function SettingsScreen() {
  const { live, snap } = useLiveWorkout();
  if (!live || !snap?.loaded) return <Loading title="Settings" />;
  return <Settings live={live} snap={snap} />;
}

type Menu = 'rest' | 'warmup' | 'gym' | null;

function Settings({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const { colors } = useTheme();
  const router = useRouter();
  const row = settingsBase(snap.settings);
  const gym = snap.gyms.find((g) => g.id === snap.prefs.gymId) ?? null;
  const unit = row.unit_weight;
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [goalMin, setGoalMin] = useState(() => goalText(row.goal_weight_min_kg, unit));
  const [goalMax, setGoalMax] = useState(() => goalText(row.goal_weight_max_kg, unit));
  const [goalUnit, setGoalUnit] = useState(unit);
  if (goalUnit !== unit) {
    // The unit changed: show the stored goal in the new one.
    setGoalUnit(unit);
    setGoalMin(goalText(row.goal_weight_min_kg, unit));
    setGoalMax(goalText(row.goal_weight_max_kg, unit));
  }

  // One write at a time, each from the row as it then stands (quick toggles don't undo each other).
  const write = useMemo(() => settingsWriter(live), [live]);
  const apply = (change: SettingsChange) => {
    setError(null);
    write(change).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const saveGoal = () => {
    try {
      apply({ goal_weight_min_kg: parseGoal(goalMin, unit), goal_weight_max_kg: parseGoal(goalMax, unit) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const steps = STEP_CHOICES[unit].map(String);
  const stepNow = String(row.weight_step_unit === unit ? row.weight_step : '');
  const stepOptions = stepNow && !steps.includes(stepNow) ? [...steps, stepNow] : steps;
  const preset = warmupPresetOf(row.warmup_scheme);
  const restNow = row.default_rest_seconds;

  const menuActions: SheetAction[] =
    menu === 'rest'
      ? [
          ...REST_CHOICES.map((s) => ({
            key: String(s),
            label: `${restNow === s ? '✓ ' : ''}${clock(s)}`,
            onPress: () => apply({ default_rest_seconds: s }),
          })),
          {
            key: 'default',
            label: `${restNow === null ? '✓ ' : ''}Default (${clock(DEFAULT_REST_SECONDS)})`,
            onPress: () => apply({ default_rest_seconds: null }),
          },
        ]
      : menu === 'warmup'
        ? WARMUP_PRESETS.map((p) => ({
            key: p.key,
            label: `${preset?.key === p.key ? '✓ ' : ''}${p.label}`,
            onPress: () => apply({ warmup_scheme: p.scheme }),
          }))
        : menu === 'gym'
          ? [
              ...snap.gyms.map((g) => ({
                key: g.id,
                label: `${g.id === gym?.id ? '✓ ' : ''}${g.name}`,
                onPress: () => apply({ active_gym_id: g.id }),
              })),
              {
                key: 'none',
                label: `${gym === null ? '✓ ' : ''}No gym (round to the step)`,
                onPress: () => apply({ active_gym_id: null }),
              },
            ]
          : [];

  const choice = (title: string, detail: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Text style={[typography.body, { color: colors.label }]}>{title}</Text>
      <Text
        style={[typography.body, { color: colors.secondaryLabel, flex: 1, textAlign: 'right' }]}
        numberOfLines={1}
      >
        {detail}
      </Text>
      <Ionicons name="chevron-forward" size={18} color={colors.tertiaryLabel} />
    </Pressable>
  );

  return (
    <StackPage title="Settings">
      {error ? (
        <Text style={[typography.footnote, styles.hint, { color: colors.danger }]} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <SectionHeader>Units</SectionHeader>
      <View style={{ gap: space.s }}>
        <Segmented
          name="Weight"
          options={['kg', 'lb'] as const}
          labels={{ kg: 'kg', lb: 'lb' }}
          value={unit}
          onChange={(u) => apply((r) => weightUnitPatch(r, u))}
        />
        <Segmented
          name="Distance"
          options={['km', 'mi'] as const}
          labels={{ km: 'km', mi: 'mi' }}
          value={row.unit_distance}
          onChange={(u) => apply({ unit_distance: u })}
        />
        <Segmented
          name="Measurements"
          options={['cm', 'in'] as const}
          labels={{ cm: 'cm', in: 'in' }}
          value={row.unit_length}
          onChange={(u) => apply({ unit_length: u })}
        />
      </View>

      <SectionHeader>Targets round to</SectionHeader>
      <Segmented
        name="Rounding step"
        options={stepOptions}
        labels={Object.fromEntries(stepOptions.map((s) => [s, `${s} ${units.massLabel(unit)}`]))}
        value={stepNow}
        onChange={(s) => apply({ weight_step: Number(s), weight_step_unit: unit })}
      />
      <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
        Progression and warm-up weights round to this, in {units.massLabel(unit)}, unless your gym is set.
      </Text>

      <SectionHeader>Gym</SectionHeader>
      <Card>
        {choice('Active gym', gym ? gym.name : 'None', () =>
          snap.gyms.length ? setMenu('gym') : router.push('/gyms'),
        )}
        <Divider />
        {choice('Gyms and plates', snap.gyms.length ? String(snap.gyms.length) : 'Add one', () =>
          router.push('/gyms'),
        )}
      </Card>
      <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
        With a gym set, targets and warm-ups round to what it can load, and sets show the plates.
      </Text>

      <SectionHeader>Defaults</SectionHeader>
      <Card>
        {choice('Rest', restNow === null ? `${clock(DEFAULT_REST_SECONDS)} (default)` : clock(restNow), () =>
          setMenu('rest'),
        )}
        <Divider />
        {choice('Warm-up', preset?.label ?? 'Custom', () => setMenu('warmup'))}
      </Card>

      <SectionHeader>{`Goal weight (${units.massLabel(unit)})`}</SectionHeader>
      <Card>
        <View style={{ paddingHorizontal: space.l, paddingBottom: space.l }}>
          <View style={{ flexDirection: 'row', gap: space.m }}>
            <View style={{ flex: 1 }}>
              <Field
                label="From"
                value={goalMin}
                onChangeText={setGoalMin}
                keyboardType="decimal-pad"
                placeholder="–"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="To"
                value={goalMax}
                onChangeText={setGoalMax}
                keyboardType="decimal-pad"
                placeholder="–"
              />
            </View>
          </View>
          <View style={{ marginTop: space.m }}>
            <Button title="Save goal" tone="tonal" onPress={saveGoal} />
          </View>
        </View>
      </Card>

      <SectionHeader>Modules</SectionHeader>
      <Card>
        {FITNESS_MODULES.map((m, i) => (
          <View key={m}>
            {i > 0 ? <Divider /> : null}
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={[typography.body, { color: colors.label }]}>{MODULE_LABEL[m].title}</Text>
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                  {MODULE_LABEL[m].detail}
                </Text>
              </View>
              <Switch
                accessibilityLabel={MODULE_LABEL[m].title}
                value={moduleOn(snap.prefs, m)}
                onValueChange={(on) => apply({ modules: { [m]: on } })}
              />
            </View>
          </View>
        ))}
      </Card>

      <SettingsMore />

      <ActionSheet
        visible={menu !== null}
        onClose={() => setMenu(null)}
        title={menu === 'rest' ? 'Default rest' : menu === 'gym' ? 'Active gym' : 'Default warm-up'}
        actions={menuActions}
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
