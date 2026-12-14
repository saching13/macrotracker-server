import { addDays } from '@macrotracker/shared/fitness';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon, OrbLoader, Section, Sheet } from '../../components/ui';
import { today } from '../../format';
import { fmtDate, FitnessNav, useInvalidateFitness } from './common';

type Routine = Schemas['FitRoutine'];
type Folder = Schemas['FitRoutineFolder'];

export function useRoutines() {
  return useQuery({
    queryKey: ['fitness', 'routines'],
    queryFn: () => unwrap(api.GET('/fitness/v1/routines')),
  });
}

export function RoutinesPage() {
  const routines = useRoutines();
  const folders = useQuery({
    queryKey: ['fitness', 'routine-folders'],
    queryFn: () => unwrap(api.GET('/fitness/v1/routine-folders')),
  });
  const [folderSheet, setFolderSheet] = useState<Folder | 'new' | null>(null);

  const list = routines.data?.routines ?? [];
  const groups: { folder: Folder | null; routines: Routine[] }[] = [
    ...(folders.data?.folders ?? [])
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((f) => ({ folder: f, routines: list.filter((r) => r.folder_id === f.id) })),
    {
      folder: null,
      routines: list.filter((r) => !r.folder_id || !folders.data?.folders.some((f) => f.id === r.folder_id)),
    },
  ];

  return (
    <>
      <h1>Routines</h1>
      <FitnessNav />
      <p className="actions">
        <Link className="button" to="/fitness/routines/new">
          <Icon name="add" /> New routine
        </Link>
        <button className="button tonal" type="button" onClick={() => setFolderSheet('new')}>
          New folder
        </button>
      </p>
      {routines.isPending ? (
        <OrbLoader message="Loading routines…" />
      ) : routines.isError ? (
        <p className="error">{routines.error.message}</p>
      ) : (
        groups.map((g) =>
          g.folder === null && g.routines.length === 0 ? null : (
            <section key={g.folder?.id ?? 'none'}>
              <div className="exercise-head">
                <h2 className="section-header grow">
                  {g.folder?.title ?? (groups.length > 1 ? 'Not in a folder' : 'All routines')}
                </h2>
                {g.folder && (
                  <button
                    className="button plain small-button"
                    type="button"
                    onClick={() => setFolderSheet(g.folder)}
                  >
                    Edit folder
                  </button>
                )}
              </div>
              <div className="card">
                {g.routines
                  .slice()
                  .sort((a, b) => a.position - b.position)
                  .map((r) => (
                    <Link
                      key={r.id}
                      className="row"
                      to="/fitness/routines/$id"
                      params={{ id: r.id }}
                      data-testid="routine"
                    >
                      <span className="grow">
                        <div className="name">{r.title}</div>
                        <div className="secondary small">
                          {r.exercises.length} exercises ·{' '}
                          {r.exercises.reduce((a, e) => a + e.sets.length, 0)} sets
                        </div>
                      </span>
                      <span aria-hidden="true">›</span>
                    </Link>
                  ))}
                {g.routines.length === 0 && <div className="row secondary">Empty folder.</div>}
              </div>
            </section>
          ),
        )
      )}
      {routines.isSuccess && list.length === 0 && <p className="secondary">No routines yet.</p>}
      <ScheduleEditor routines={list} />
      {folderSheet && (
        <FolderSheet
          folder={folderSheet === 'new' ? null : folderSheet}
          onClose={() => setFolderSheet(null)}
        />
      )}
    </>
  );
}

function FolderSheet({ folder, onClose }: { folder: Folder | null; onClose: () => void }) {
  const invalidate = useInvalidateFitness();
  const [title, setTitle] = useState(folder?.title ?? '');
  const save = useMutation({
    mutationFn: () =>
      folder
        ? unwrap(
            api.PATCH('/fitness/v1/routine-folders/{id}', {
              params: { path: { id: folder.id } },
              body: { title: title.trim() },
            }),
          )
        : unwrap(api.POST('/fitness/v1/routine-folders', { body: { id: newId(), title: title.trim() } })),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () =>
      unwrap(api.DELETE('/fitness/v1/routine-folders/{id}', { params: { path: { id: folder!.id } } })),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  return (
    <Sheet title={folder ? 'Edit folder' : 'New folder'} onClose={onClose}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (title.trim()) save.mutate();
        }}
      >
        <label className="field">
          <span>Folder name</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        {(save.error ?? remove.error) && <p className="error">{(save.error ?? remove.error)!.message}</p>}
        <p className="actions">
          <button className="button" type="submit" disabled={!title.trim() || save.isPending}>
            Save
          </button>
          {folder && (
            <button className="button danger" type="button" onClick={() => remove.mutate()}>
              Delete folder
            </button>
          )}
        </p>
        {folder && <p className="footer">Deleting a folder keeps its routines.</p>}
      </form>
    </Sheet>
  );
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The weekly or rotating plan, and one-off moves of a session to another day. */
function ScheduleEditor({ routines }: { routines: Routine[] }) {
  const invalidate = useInvalidateFitness();
  const date = today();
  const view = useQuery({
    queryKey: ['fitness', 'schedule'],
    queryFn: () => unwrap(api.GET('/fitness/v1/schedule')),
  });
  const next = useQuery({
    queryKey: ['fitness', 'next', date],
    queryFn: () => unwrap(api.GET('/fitness/v1/schedule/next', { params: { query: { today: date } } })),
  });
  const [draft, setDraft] = useState<Schemas['PutFitSchedule'] | null>(null);
  const [moveFrom, setMoveFrom] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const current = view.data?.schedule;
  const edit =
    draft ??
    (current
      ? { mode: current.mode, week_start: current.week_start, slots: current.slots }
      : { mode: 'weekly' as const, week_start: 'mon' as const, slots: [] });

  const save = useMutation({
    mutationFn: () => unwrap(api.PUT('/fitness/v1/schedule', { body: edit })),
    onSuccess: async () => {
      setDraft(null);
      await invalidate();
    },
  });
  const addMove = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/fitness/v1/schedule/moves', {
          body: { id: newId(), from_date: moveFrom, to_date: moveTo },
        }),
      ),
    onSuccess: async () => {
      setMoveFrom('');
      setMoveTo('');
      await invalidate();
    },
  });
  const removeMove = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/fitness/v1/schedule/moves/{id}', { params: { path: { id } } })),
    onSuccess: invalidate,
  });

  const slotRoutine = (slot: number) => edit.slots.find((s) => s.slot === slot)?.routine_id ?? '';
  const setSlot = (slot: number, routine_id: string) =>
    setDraft({
      ...edit,
      slots: [...edit.slots.filter((s) => s.slot !== slot), { slot, routine_id: routine_id || null }]
        .filter((s) => edit.mode === 'rotation' || s.routine_id)
        .sort((a, b) => a.slot - b.slot),
    });
  const routineSelect = (value: string, onChange: (v: string) => void, aria: string) => (
    <select
      className="input compact"
      aria-label={aria}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Rest</option>
      {routines.map((r) => (
        <option key={r.id} value={r.id}>
          {r.title}
        </option>
      ))}
    </select>
  );

  if (view.isPending) return <OrbLoader />;
  return (
    <>
      <Section
        header="Schedule"
        footer={
          next.data?.next
            ? `Next: ${next.data.next.routine_title} on ${fmtDate(next.data.next.date)}.`
            : 'Weekly: a routine per weekday. Rotation: the routines in order, each after the last one done.'
        }
      >
        <div className="row wrap">
          <div className="segmented" role="group" aria-label="Schedule mode">
            {(['weekly', 'rotation'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={edit.mode === m}
                onClick={() => setDraft({ ...edit, mode: m, slots: [] })}
              >
                {m === 'weekly' ? 'Weekly' : 'Rotation'}
              </button>
            ))}
          </div>
          <label className="inline-field">
            <span className="secondary small">Week starts</span>
            <select
              className="input compact"
              value={edit.week_start}
              onChange={(e) => setDraft({ ...edit, week_start: e.target.value as 'mon' | 'sun' })}
            >
              <option value="mon">Monday</option>
              <option value="sun">Sunday</option>
            </select>
          </label>
        </div>
        {edit.mode === 'weekly'
          ? WEEKDAYS.map((d, i) => (
              <div className="row" key={d}>
                <span className="grow">{d}</span>
                {routineSelect(slotRoutine(i + 1), (v) => setSlot(i + 1, v), d)}
              </div>
            ))
          : edit.slots.map((s, i) => (
              <div className="row" key={s.slot}>
                <span className="grow">Day {i + 1}</span>
                {routineSelect(s.routine_id ?? '', (v) => setSlot(s.slot, v), `Rotation day ${i + 1}`)}
                <button
                  className="icon-button"
                  type="button"
                  aria-label={`Remove day ${i + 1}`}
                  onClick={() =>
                    setDraft({
                      ...edit,
                      slots: edit.slots.filter((x) => x.slot !== s.slot).map((x, n) => ({ ...x, slot: n })),
                    })
                  }
                >
                  <Icon name="close" />
                </button>
              </div>
            ))}
        {edit.mode === 'rotation' && (
          <button
            className="row"
            type="button"
            onClick={() =>
              setDraft({
                ...edit,
                slots: [...edit.slots, { slot: edit.slots.length, routine_id: routines[0]?.id ?? null }],
              })
            }
          >
            <span className="grow">+ Add day</span>
          </button>
        )}
        {draft && (
          <div className="row">
            <span className="grow" />
            <button className="button tonal" type="button" onClick={() => setDraft(null)}>
              Discard
            </button>
            <button className="button" type="button" disabled={save.isPending} onClick={() => save.mutate()}>
              Save schedule
            </button>
          </div>
        )}
      </Section>
      {save.isError && <p className="error">{save.error.message}</p>}

      {current && (
        <Section header="Moved sessions" footer="Moving a session changes that one day, not the plan.">
          {(view.data?.moves ?? [])
            .filter((m) => m.from_date >= addDays(date, -30))
            .map((m) => (
              <div className="row" key={m.id}>
                <span className="grow">
                  {fmtDate(m.from_date)} → {fmtDate(m.to_date)}
                </span>
                <button className="button danger" type="button" onClick={() => removeMove.mutate(m.id)}>
                  Undo
                </button>
              </div>
            ))}
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault();
              if (moveFrom && moveTo && moveFrom !== moveTo) addMove.mutate();
            }}
          >
            <input
              className="input compact"
              type="date"
              aria-label="Move from"
              value={moveFrom}
              onChange={(e) => setMoveFrom(e.target.value)}
            />
            <span aria-hidden="true">→</span>
            <input
              className="input compact"
              type="date"
              aria-label="Move to"
              value={moveTo}
              onChange={(e) => setMoveTo(e.target.value)}
            />
            <button
              className="button tonal"
              type="submit"
              disabled={!moveFrom || !moveTo || moveFrom === moveTo}
            >
              Move
            </button>
          </form>
          {addMove.isError && <p className="error row">{addMove.error.message}</p>}
        </Section>
      )}
    </>
  );
}
