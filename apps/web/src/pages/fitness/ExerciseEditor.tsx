import { EQUIPMENT, EXERCISE_TYPES, type ExerciseType, MUSCLE_GROUPS } from '@macrotracker/shared/fitness';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, newId, unwrap } from '../../api/client';
import {
  AppButton,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  PickerRow,
  Section,
  Sheet,
  useConfirm,
} from '../../ui';
import { DISCARD } from '../../ui/Editor';
import { type FitExercise, label, readNow, useInvalidateFitness } from './common';
import { equipmentName } from './ExercisePicker';
import './exercises.css';

export const TYPE_NAME: Record<ExerciseType, string> = {
  weight_reps: 'Weight and reps',
  reps_only: 'Reps only',
  bodyweight_reps: 'Bodyweight reps',
  bodyweight_assisted_reps: 'Assisted bodyweight reps',
  duration: 'Time',
  weight_duration: 'Weight and time',
  distance_duration: 'Distance and time',
  short_distance_weight: 'Weight and distance',
};

export const exerciseQuery = (id: string) => ({
  queryKey: ['fitness', 'exercise', id],
  queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}', { params: { path: { id } } })),
});
export const recordsQuery = (id: string) => ({
  queryKey: ['fitness', 'records', id],
  queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}/records', { params: { path: { id } } })),
});

/** What a write answered shows at once; the refetch brings the rest up to date. */
export function useExerciseSaved() {
  const qc = useQueryClient();
  const invalidate = useInvalidateFitness();
  return (saved: FitExercise) => {
    qc.setQueryData(['fitness', 'exercise', saved.id], saved);
    void invalidate();
  };
}

/** Leaving the page asks first while `dirty`; what's returned asks before closing a form in it. */
export function useDiscard(dirty: boolean): () => Promise<boolean> {
  const confirm = useConfirm();
  const ask = useCallback(
    async () => !dirty || (await confirm({ ...DISCARD, message: 'What you changed hasn’t been saved.' })),
    [confirm, dirty],
  );
  useBlocker({ shouldBlockFn: async () => !(await ask()), enableBeforeUnload: true, disabled: !dirty });
  return ask;
}

type Fields = Pick<FitExercise, 'title' | 'type' | 'equipment' | 'primary_muscle' | 'secondary_muscles'>;
const FRESH: Fields = {
  title: '',
  type: 'weight_reps',
  equipment: 'barbell',
  primary_muscle: 'chest',
  secondary_muscles: [],
};

/** The fields that differ; muscles in another order are the same. */
function changes(a: Fields, b: Fields): Partial<Fields> {
  const text = (v: Fields[keyof Fields]) => (typeof v === 'string' ? v : [...v].sort().join());
  return Object.fromEntries(
    (Object.keys(FRESH) as (keyof Fields)[]).filter((k) => text(a[k]) !== text(b[k])).map((k) => [k, a[k]]),
  );
}

/** Makes an exercise of your own, or edits the one with this `id`. */
export function ExerciseSheet({
  id,
  onSaved,
  onClose,
}: {
  id?: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const discard = useDiscard(dirty);
  return (
    <Sheet
      title={id ? 'Edit Exercise' : 'New Exercise'}
      onClose={() => void discard().then((yes) => yes && onClose())}
    >
      {id ? (
        <EditForm id={id} onDirty={setDirty} onSaved={onSaved} />
      ) : (
        <Form base={FRESH} onDirty={setDirty} onSaved={onSaved} />
      )}
    </Sheet>
  );
}

interface FormProps {
  onDirty: (dirty: boolean) => void;
  onSaved: () => void;
}

function EditForm({ id, ...rest }: { id: string } & FormProps) {
  const exercise = useQuery({ ...exerciseQuery(id), refetchOnMount: 'always' });
  const records = useQuery({ ...recordsQuery(id), refetchOnMount: 'always' });
  const now = readNow(exercise);
  if (!now) {
    return exercise.isError ? <ErrorText error={exercise.error} /> : <Loading label="Loading the exercise" />;
  }
  if (!records.isFetchedAfterMount) return <Loading label="Loading the exercise" />;
  return <Form id={id} base={now} sessions={records.data?.sessions ?? null} {...rest} />;
}

function Form({
  id,
  base: opened,
  sessions = 0,
  onDirty,
  onSaved,
}: {
  id?: string;
  base: Fields;
  /** How many workouts have it; null when that couldn't be read. */
  sessions?: number | null;
} & FormProps) {
  // As it was when editing began, so what's typed outlives a refresh.
  const [base] = useState(opened);
  const [draft, setDraft] = useState<Fields>(base);
  // Kept for the form, so trying again after an error doesn't make two.
  const [fresh] = useState(newId);
  const change = (patch: Partial<Fields>) => setDraft((d) => ({ ...d, ...patch }));
  const saved = useExerciseSaved();
  const save = useMutation({
    mutationFn: ({ next, patch }: { next: Fields; patch: Partial<Fields> }) =>
      id
        ? unwrap(api.PATCH('/fitness/v1/exercises/{id}', { params: { path: { id } }, body: patch }))
        : unwrap(api.POST('/fitness/v1/exercises', { body: { ...next, id: fresh } })),
    onSuccess: saved,
  });

  const dirty = Object.keys(changes(draft, base)).length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  // The form was inert while saving, so the focus is gone.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (save.isError) form.current?.querySelector<HTMLElement>('[type="submit"]')?.focus();
  }, [save.isError]);

  const locked = sessions !== 0;
  const title = draft.title.trim();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title || save.isPending) return;
    const next: Fields = {
      ...draft,
      title: draft.title === base.title ? base.title : title,
      secondary_muscles:
        draft.primary_muscle === base.primary_muscle
          ? draft.secondary_muscles
          : draft.secondary_muscles.filter((m) => m !== draft.primary_muscle),
    };
    const patch = changes(next, base);
    if (locked) delete patch.type;
    if (id && Object.keys(patch).length === 0) onSaved();
    else save.mutate({ next, patch }, { onSuccess: onSaved });
  };

  return (
    <form ref={form} className="page-body" onSubmit={submit} inert={save.isPending}>
      <Section>
        <FieldRow
          label="Name"
          value={draft.title}
          maxLength={200}
          autoComplete="off"
          data-autofocus={id ? undefined : true}
          onChange={(e) => change({ title: e.target.value })}
        />
      </Section>
      <Section
        footer={
          sessions === null
            ? 'How it’s logged can’t change now: its history couldn’t be checked.'
            : locked &&
              'How it’s logged can’t change once you’ve logged it: past sets would lose their numbers.'
        }
      >
        {locked ? (
          <ListRow title="How It’s Logged" detail={TYPE_NAME[base.type]} />
        ) : (
          <PickerRow
            title="How It’s Logged"
            value={draft.type}
            options={EXERCISE_TYPES.map((value) => ({ value, label: TYPE_NAME[value] }))}
            onChange={(type) => change({ type })}
          />
        )}
        <PickerRow
          title="Equipment"
          value={draft.equipment}
          options={EQUIPMENT.map((value) => ({ value, label: equipmentName(value) }))}
          onChange={(equipment) => change({ equipment })}
        />
        <PickerRow
          title="Main Muscle"
          value={draft.primary_muscle}
          options={MUSCLE_GROUPS.map((value) => ({ value, label: label(value) }))}
          onChange={(primary_muscle) => change({ primary_muscle })}
        />
      </Section>
      <fieldset className="ex-muscles">
        <legend>Secondary Muscles</legend>
        {MUSCLE_GROUPS.filter((m) => m !== draft.primary_muscle).map((m) => (
          <label key={m}>
            <input
              type="checkbox"
              checked={draft.secondary_muscles.includes(m)}
              onChange={(e) =>
                change({
                  secondary_muscles: e.target.checked
                    ? [...draft.secondary_muscles, m]
                    : draft.secondary_muscles.filter((x) => x !== m),
                })
              }
            />
            {label(m)}
          </label>
        ))}
      </fieldset>
      <ErrorText error={save.error} />
      <AppButton kind="filled" wide type="submit" disabled={!title || save.isPending}>
        {save.isPending ? 'Saving…' : 'Save'}
      </AppButton>
    </form>
  );
}
