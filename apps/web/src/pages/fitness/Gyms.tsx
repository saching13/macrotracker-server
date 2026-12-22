import { type Gym, gymLoader, plateLine } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { ErrorText, ListRow, Loading, Page, Section } from '../../ui';
import { readNow, useUnits } from './common';
import { GymEditor } from './GymEditor';

/*
 * Gyms (F7): each gym's bars, plates (with how many), dumbbells,
 * kettlebells and machine stacks, in the gym's unit. The active gym is what
 * targets and warm-ups round to, and what the plate lines on sets are worked
 * out for.
 */

export type GymOut = Schemas['FitGym'];
export const gymsKey = ['fitness', 'gyms'] as const;

const gymsQuery = { queryKey: gymsKey, queryFn: () => unwrap(api.GET('/fitness/v1/gyms')) };

export function useGyms() {
  return useQuery(gymsQuery);
}

/**
 * The gym a workout's sets are loaded at: its own, when still there. Only a
 * new workout (`isNew`) falls back to the active gym; a past one without a
 * gym (or whose gym was deleted) has none, as on the phone.
 */
export function useGymFor(gymId: string | null | undefined, { isNew }: { isNew: boolean }): GymOut | null {
  const gyms = useGyms();
  const own = gymId ? gyms.data?.gyms.find((x) => x.id === gymId) : undefined;
  if (own) return own;
  return isNew ? (gyms.data?.gyms.find((x) => x.id === gyms.data?.active_gym_id) ?? null) : null;
}

/** "20 + 2×(20, 5) kg" for a set, or null (no gym, no plate math for the exercise, no weight). */
export function setPlates(
  gym: Gym | null,
  exercise: { id: string; equipment: Schemas['FitExercise']['equipment'] } | undefined,
  kg: number | null | undefined,
): string | null {
  if (!gym || !exercise) return null;
  // The gym as the query holds it: the same object each render, so its loaders are reused.
  return plateLine(gymLoader(gym, { equipment: exercise.equipment, exercise_id: exercise.id }), kg);
}

export function GymsPage() {
  const gyms = useGyms();
  return (
    <Page title="Gyms" back={{ to: '/fitness/settings', label: 'Settings' }} narrow>
      <ErrorText error={gyms.error} />
      {gyms.isPending && <Loading label="Loading gyms" />}
      {gyms.data && (
        <Section footer="Targets and warm-ups round to what the active gym can load, and barbell sets show the plates.">
          {gyms.data.gyms.map((g) => (
            <ListRow
              key={g.id}
              title={g.name}
              detail={summary(g)}
              value={g.id === gyms.data.active_gym_id ? 'Active' : undefined}
              to="/fitness/gyms/$id"
              params={{ id: g.id }}
            />
          ))}
          {gyms.data.gyms.length === 0 && <ListRow title="No gyms yet." />}
          <Link className="list-row action" to="/fitness/gyms/$id" params={{ id: 'new' }}>
            <span className="row-text">Add Gym</span>
          </Link>
        </Section>
      )}
    </Page>
  );
}

function summary(g: GymOut): string {
  const parts: string[] = [];
  if (g.bars[0]) parts.push(`${g.bars[0].weight} ${g.unit} bar`);
  const plates = g.plates.reduce((n, p) => n + p.count, 0);
  if (plates) parts.push(`${plates} plates`);
  if (g.dumbbells.length) {
    parts.push(
      `dumbbells ${Math.min(...g.dumbbells.map((r) => r.min))}–${Math.max(...g.dumbbells.map((r) => r.max))}`,
    );
  }
  if (g.machines.length) parts.push(`${g.machines.length} machine${g.machines.length === 1 ? '' : 's'}`);
  return parts.join(', ') || 'No equipment yet';
}

export function GymEditPage() {
  const { id } = useParams({ from: '/fitness/gyms/$id' });
  const gyms = useQuery({ ...gymsQuery, refetchOnMount: 'always' });
  const list = readNow(gyms);
  const units = useUnits();
  // The gym as it was opened: the editor stays while the list is fetched again, also when that no
  // longer has the gym, as after a delete.
  const [opened, setOpened] = useState<GymOut | null>(null);
  const found = list?.gyms.find((g) => g.id === id);
  if (found && opened?.id !== id) setOpened(found);
  const gym = opened?.id === id ? opened : found;
  if (gym || (id === 'new' && list)) {
    return (
      <GymEditor key={id} gym={gym ?? null} active={list?.active_gym_id === id} unit={units.unit_weight} />
    );
  }
  return (
    <Page title="Edit Gym" back={{ to: '/fitness/gyms', label: 'Gyms' }} narrow>
      {gyms.isFetching ? (
        <Loading label="Loading the gym" />
      ) : (
        <ErrorText error={gyms.error ?? 'No such gym.'} />
      )}
    </Page>
  );
}
