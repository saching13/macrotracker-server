import {
  type Choice,
  ErrorText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  SwitchRow,
} from '@macrotracker/native-ui';
import { units } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { describeSync } from '../sync/sync-status';
import { clock } from '../workout/fields';
import type { LiveSnapshot, LiveWorkout } from '../workout/live';
import { useLiveWorkout } from '../workout/provider';
import { DEFAULT_REST_SECONDS, moduleOn } from '../workout/types';
import { AboutSection, DataSection } from './more-sections';
import {
  FITNESS_MODULES,
  MODULE_LABEL,
  REST_CHOICES,
  STEP_CHOICES,
  WARMUP_PRESETS,
  type SettingsChange,
  goalText,
  settingsBase,
  settingsWriter,
  warmupPresetOf,
  weightUnitPatch,
} from './settings';

/**
 * The Settings sheet's first screen: the account, units, workout defaults,
 * which areas of the app are on, import and export, and About. Each change
 * writes the account's `fit_settings` row at once (it syncs to the web and
 * other phones). The account stays reachable even if the local database
 * can't open: that's where Sign Out is.
 */
export function SettingsScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { email } = useSession();
  const sync = useSyncStatus();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <Page>
      <HeaderActions actions={[{ icon: 'close', label: 'Close', onPress: close }]} />
      <Section>
        <ListRow
          title={email ?? 'Account'}
          subtitle={sync.dbError ? 'Sync unavailable' : describeSync(sync).status}
          testID="settings-account"
          onPress={() => router.push('/account')}
        />
      </Section>
      {live && snap?.loaded ? <Preferences live={live} snap={snap} /> : sync.dbError ? null : <Loading />}
      <DataSection />
      <AboutSection />
    </Page>
  );
}

const KG_LB = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const;
const KM_MI = [
  { value: 'km', label: 'km' },
  { value: 'mi', label: 'mi' },
] as const;
const CM_IN = [
  { value: 'cm', label: 'cm' },
  { value: 'in', label: 'in' },
] as const;
const REST: readonly Choice<string>[] = [
  ...REST_CHOICES.map((s) => ({ value: String(s), label: clock(s) })),
  { value: 'default', label: `Default (${clock(DEFAULT_REST_SECONDS)})` },
];
const WARMUPS: readonly Choice<string>[] = WARMUP_PRESETS.map((p) => ({ value: p.key, label: p.label }));
const NO_GYM = 'none';

function Preferences({ live, snap }: { live: LiveWorkout; snap: LiveSnapshot }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const row = settingsBase(snap.settings);
  const unit = row.unit_weight;
  const gym = snap.gyms.find((g) => g.id === snap.prefs.gymId) ?? null;

  // One write at a time, each from the row as it then stands (quick toggles don't undo each other).
  const write = useMemo(() => settingsWriter(live), [live]);
  const apply = (change: SettingsChange) => {
    setError(null);
    write(change).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  const steps = STEP_CHOICES[unit].map((s) => ({ value: String(s), label: `${s} ${units.massLabel(unit)}` }));
  // The stored step can be one that isn't offered, or in the other unit (set on the web).
  const step =
    row.weight_step_unit === unit && steps.some((s) => s.value === String(row.weight_step))
      ? String(row.weight_step)
      : null;
  const preset = warmupPresetOf(row.warmup_scheme);
  const rest = row.default_rest_seconds === null ? 'default' : String(row.default_rest_seconds);

  return (
    <>
      <ErrorText>{error}</ErrorText>
      <Section title="Units">
        <PickerRow
          title="Weight"
          value={unit}
          choices={KG_LB}
          onChange={(u) => apply((r) => weightUnitPatch(r, u))}
        />
        <PickerRow
          title="Distance"
          value={row.unit_distance}
          choices={KM_MI}
          onChange={(u) => apply({ unit_distance: u })}
        />
        <PickerRow
          title="Measurements"
          value={row.unit_length}
          choices={CM_IN}
          onChange={(u) => apply({ unit_length: u })}
        />
      </Section>

      <Section title="Workouts" footer="With a gym set, targets round to weights it can load.">
        <PickerRow
          title="Default Rest"
          value={REST.some((c) => c.value === rest) ? rest : null}
          valueLabel={clock(row.default_rest_seconds ?? DEFAULT_REST_SECONDS)}
          choices={REST}
          onChange={(v) => apply({ default_rest_seconds: v === 'default' ? null : Number(v) })}
        />
        <PickerRow
          title="Warm-up"
          value={preset?.key ?? null}
          valueLabel={preset?.label ?? 'Custom'}
          choices={WARMUPS}
          onChange={(key) =>
            apply({ warmup_scheme: WARMUP_PRESETS.find((p) => p.key === key)?.scheme ?? null })
          }
        />
        <PickerRow
          title="Round Targets To"
          value={step}
          valueLabel={`${row.weight_step} ${units.massLabel(row.weight_step_unit)}`}
          choices={steps}
          onChange={(s) => apply({ weight_step: Number(s), weight_step_unit: unit })}
        />
        {snap.gyms.length > 0 ? (
          <PickerRow
            title="Active Gym"
            value={gym?.id ?? NO_GYM}
            valueLabel={gym?.name ?? 'None'}
            choices={[
              ...snap.gyms.map((g) => ({ value: g.id, label: g.name })),
              { value: NO_GYM, label: 'No Gym' },
            ]}
            onChange={(id) => apply({ active_gym_id: id === NO_GYM ? null : id })}
          />
        ) : (
          <ListRow title="Active Gym" value="None" onPress={() => router.push('/gyms')} />
        )}
        <ListRow
          title="Gyms and Plates"
          value={snap.gyms.length > 0 ? String(snap.gyms.length) : 'None'}
          onPress={() => router.push('/gyms')}
        />
        <ListRow
          title="Goal Weight"
          value={goalRange(
            goalText(row.goal_weight_min_kg, unit),
            goalText(row.goal_weight_max_kg, unit),
            unit,
          )}
          onPress={() => router.push('/goal-weight')}
        />
      </Section>

      <Section title="Show in App">
        {FITNESS_MODULES.map((m) => (
          <SwitchRow
            key={m}
            title={MODULE_LABEL[m].title}
            subtitle={MODULE_LABEL[m].detail}
            value={moduleOn(snap.prefs, m)}
            onChange={(on) => apply({ modules: { [m]: on } })}
          />
        ))}
      </Section>
    </>
  );
}

function goalRange(min: string, max: string, unit: 'kg' | 'lb'): string {
  const u = units.massLabel(unit);
  if (min && max) return min === max ? `${min} ${u}` : `${min}–${max} ${u}`;
  if (min) return `From ${min} ${u}`;
  if (max) return `Up to ${max} ${u}`;
  return 'Not set';
}
