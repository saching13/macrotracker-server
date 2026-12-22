import { FITNESS_MODULES } from '@macrotracker/shared/fitness';
import { displayToKg, massLabel } from '@macrotracker/shared/units';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { OrbLoader, Section } from '../../components/ui';
import { FitnessNav, settingsKey, useFitnessSettings, weightInput } from './common';
import { useGyms } from './Gyms';

const MODULE_LABELS: Record<string, { name: string; help: string }> = {
  cardio: { name: 'Cardio', help: 'Distance exercises in the library and pickers' },
  body: { name: 'Body', help: 'Measures (body measurements)' },
  photos: { name: 'Progress photos', help: 'Coming with progress photos' },
  progression: { name: 'Progression', help: 'Progression rules on routine exercises' },
};

export function FitnessSettingsPage() {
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
  if (settings.isPending) return <OrbLoader message="Loading settings…" />;
  if (settings.isError) return <p className="error">{settings.error.message}</p>;
  const s = settings.data;
  const seg = <T extends string>(
    aria: string,
    values: readonly T[],
    current: T,
    patch: (v: T) => Schemas['UpdateFitSettings'],
    text = (v: T) => v as string,
  ) => (
    <div className="segmented" role="group" aria-label={aria}>
      {values.map((v) => (
        <button key={v} type="button" aria-pressed={current === v} onClick={() => set.mutate(patch(v))}>
          {text(v)}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <h1>Fitness settings</h1>
      <FitnessNav />
      <Section
        header="Units"
        footer="How values show here and in the app. Everything is stored in metric, so switching never changes your history."
      >
        <div className="row">
          <span className="grow">Weight</span>
          {seg('Weight unit', ['kg', 'lb'] as const, s.unit_weight, (v) => ({
            unit_weight: v,
            // The step follows the unit: 2.5 kg or 5 lb.
            ...(s.weight_step_unit !== v ? { weight_step: v === 'lb' ? 5 : 2.5, weight_step_unit: v } : {}),
          }))}
        </div>
        <div className="row">
          <span className="grow">Distance</span>
          {seg('Distance unit', ['km', 'mi'] as const, s.unit_distance, (v) => ({ unit_distance: v }))}
        </div>
        <div className="row">
          <span className="grow">Body measurements</span>
          {seg('Length unit', ['cm', 'in'] as const, s.unit_length, (v) => ({ unit_length: v }))}
        </div>
      </Section>

      <Section header="Training">
        <NumberRow
          name="Weight rounding step"
          suffix={s.weight_step_unit}
          value={String(s.weight_step)}
          onSave={(n) =>
            n != null && n > 0 && set.mutate({ weight_step: n, weight_step_unit: s.unit_weight })
          }
        />
        <NumberRow
          name="Default rest (seconds)"
          suffix="s"
          value={s.default_rest_seconds == null ? '' : String(s.default_rest_seconds)}
          onSave={(n) => set.mutate({ default_rest_seconds: n == null ? null : Math.round(n) })}
        />
        <NumberRow
          name="Goal weight, from"
          suffix={massLabel(s.unit_weight)}
          value={weightInput(s.goal_weight_min_kg, s.unit_weight)}
          onSave={(n) => set.mutate({ goal_weight_min_kg: n == null ? null : displayToKg(n, s.unit_weight) })}
        />
        <NumberRow
          name="Goal weight, to"
          suffix={massLabel(s.unit_weight)}
          value={weightInput(s.goal_weight_max_kg, s.unit_weight)}
          onSave={(n) => set.mutate({ goal_weight_max_kg: n == null ? null : displayToKg(n, s.unit_weight) })}
        />
      </Section>
      {set.isError && <p className="error">{set.error.message}</p>}

      <Section
        header="Gym"
        footer="With an active gym, targets and warm-ups round to what it can load (instead of the rounding step), and barbell sets show the plates."
      >
        <label className="row">
          <span className="grow">Active gym</span>
          <select
            className="input compact"
            aria-label="Active gym"
            value={gyms.data?.active_gym_id ?? ''}
            onChange={(e) => set.mutate({ active_gym_id: e.target.value || null })}
          >
            <option value="">None (the rounding step)</option>
            {gyms.data?.gyms.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <Link className="row" to="/fitness/gyms">
          <span className="grow">Gyms: bars, plates, dumbbells and machines</span>
          <span aria-hidden="true">›</span>
        </Link>
      </Section>

      <Section
        header="Modules"
        footer="Switched-off modules are hidden here and in the app; their data stays."
      >
        {FITNESS_MODULES.map((m) => (
          <label className="row" key={m}>
            <span className="grow">
              <div className="name">{MODULE_LABELS[m]?.name ?? m}</div>
              <div className="secondary small">{MODULE_LABELS[m]?.help}</div>
            </span>
            <input
              type="checkbox"
              className="switch"
              role="switch"
              checked={s.modules[m] !== false}
              onChange={(e) => set.mutate({ modules: { [m]: e.target.checked } })}
            />
          </label>
        ))}
      </Section>

      <Section header="Data">
        <Link className="row" to="/fitness/import">
          <span className="grow">Import from Hevy, Strong or FitNotes, and export</span>
          <span aria-hidden="true">›</span>
        </Link>
        <Link className="row" to="/macro/settings">
          <span className="grow">Access tokens for AI agents (fitness scopes)</span>
          <span aria-hidden="true">›</span>
        </Link>
      </Section>
      <Section>
        <Link className="row" to="/macro">
          <span className="grow">Open MacroTracker</span>
          <span aria-hidden="true">›</span>
        </Link>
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
    <label className="row">
      <span className="grow">{name}</span>
      <input
        className="input compact"
        inputMode="decimal"
        aria-label={name}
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
      <span className="secondary small">{suffix}</span>
    </label>
  );
}
