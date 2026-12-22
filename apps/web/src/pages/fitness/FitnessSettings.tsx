import { FITNESS_MODULES } from '@macrotracker/shared/fitness';
import { displayToKg, massLabel } from '@macrotracker/shared/units';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import {
  Columns,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  SwitchRow,
} from '../../ui';
import { AccountSection } from '../settings/Account';
import { settingsKey, useFitnessSettings, weightInput } from './common';
import { useGyms } from './Gyms';

const MODULE_LABELS: Record<string, { name: string; help: string }> = {
  cardio: { name: 'Cardio', help: 'Distance exercises in the library and pickers' },
  body: { name: 'Body Measurements', help: 'Weight, waist and other sizes' },
  photos: { name: 'Progress Photos', help: 'In the phone app' },
  progression: { name: 'Progression', help: 'Progression rules on routine exercises' },
};

const same = <T extends string>(...values: T[]) => values.map((v) => ({ value: v, label: v as string }));

/** Fitness's settings: its units, defaults, gyms and modules, its data, and the account. */
export function FitnessSettingsPage() {
  return (
    <Page title="Settings">
      <Columns>
        <div>
          <FitnessSections />
        </div>
        <div>
          <AccountSection />
          <Section header="Data">
            <ListRow
              title="Import and Export"
              detail="From Hevy, Strong or FitNotes, or everything you’ve logged here"
              to="/fitness/import"
            />
          </Section>
          <Section>
            <ListRow title="Open MacroTracker" to="/macro" />
          </Section>
        </div>
      </Columns>
    </Page>
  );
}

function FitnessSections() {
  const qc = useQueryClient();
  const settings = useFitnessSettings();
  const gyms = useGyms();
  const set = useMutation({
    mutationFn: (body: Schemas['UpdateFitSettings']) => unwrap(api.PATCH('/fitness/v1/settings', { body })),
    onSuccess: async (s) => {
      qc.setQueryData(settingsKey, s);
      await qc.invalidateQueries({ queryKey: ['fitness'] });
    },
  });
  if (settings.isPending) return <Loading />;
  if (settings.isError) return <ErrorText error={settings.error} />;
  const s = settings.data;
  return (
    <>
      <ErrorText error={set.error} />
      <Section
        header="Units"
        footer="How values show here and in the app. Everything is stored in metric, so switching never changes your history."
      >
        <PickerRow
          title="Weight"
          value={s.unit_weight}
          options={same('kg', 'lb')}
          onChange={(v) =>
            set.mutate({
              unit_weight: v,
              // The step follows the unit: 2.5 kg or 5 lb.
              ...(s.weight_step_unit !== v ? { weight_step: v === 'lb' ? 5 : 2.5, weight_step_unit: v } : {}),
            })
          }
        />
        <PickerRow
          title="Distance"
          value={s.unit_distance}
          options={same('km', 'mi')}
          onChange={(v) => set.mutate({ unit_distance: v })}
        />
        <PickerRow
          title="Body Size"
          value={s.unit_length}
          options={same('cm', 'in')}
          onChange={(v) => set.mutate({ unit_length: v })}
        />
      </Section>

      <Section
        header="Workouts"
        footer="With an active gym, targets and warm-ups round to what it can load instead of the rounding step, and barbell sets show the plates."
      >
        <PickerRow
          title="Active Gym"
          value={gyms.data?.active_gym_id ?? ''}
          options={[
            { value: '', label: 'None' },
            ...(gyms.data?.gyms ?? []).map((g) => ({ value: g.id, label: g.name })),
          ]}
          onChange={(v) => set.mutate({ active_gym_id: v || null })}
        />
        <ListRow title="Gyms and Plates" to="/fitness/gyms" />
        <NumberRow
          name="Weight Rounding Step"
          suffix={s.weight_step_unit}
          value={String(s.weight_step)}
          onSave={(n) =>
            n != null && n > 0 && set.mutate({ weight_step: n, weight_step_unit: s.unit_weight })
          }
        />
        <NumberRow
          name="Default Rest"
          suffix="s"
          value={s.default_rest_seconds == null ? '' : String(s.default_rest_seconds)}
          onSave={(n) => set.mutate({ default_rest_seconds: n == null ? null : Math.round(n) })}
        />
        <NumberRow
          name="Goal Weight, From"
          suffix={massLabel(s.unit_weight)}
          value={weightInput(s.goal_weight_min_kg, s.unit_weight)}
          onSave={(n) => set.mutate({ goal_weight_min_kg: n == null ? null : displayToKg(n, s.unit_weight) })}
        />
        <NumberRow
          name="Goal Weight, To"
          suffix={massLabel(s.unit_weight)}
          value={weightInput(s.goal_weight_max_kg, s.unit_weight)}
          onSave={(n) => set.mutate({ goal_weight_max_kg: n == null ? null : displayToKg(n, s.unit_weight) })}
        />
      </Section>

      <Section header="Features" footer="What’s switched off is hidden here and in the app; its data stays.">
        {FITNESS_MODULES.map((m) => (
          <SwitchRow
            key={m}
            title={MODULE_LABELS[m]?.name ?? m}
            detail={MODULE_LABELS[m]?.help}
            value={s.modules[m] !== false}
            onChange={(on) => set.mutate({ modules: { [m]: on } })}
          />
        ))}
      </Section>
    </>
  );
}

/** A number saved on blur or Enter; empty clears it. */
function NumberRow({
  name,
  suffix,
  value,
  onSave,
}: {
  name: string;
  suffix: string;
  value: string;
  onSave: (n: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const t = text.trim().replace(',', '.');
    const n = Number(t);
    if (t === '' || Number.isFinite(n)) onSave(t === '' ? null : n);
    setText(null);
  };
  return (
    <FieldRow
      label={name}
      suffix={suffix}
      inputMode="decimal"
      placeholder="None"
      value={text ?? value}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}
