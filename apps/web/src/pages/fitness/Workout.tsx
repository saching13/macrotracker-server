import { addDays } from '@macrotracker/shared/fitness';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useMemo, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../components/ui';
import { today } from '../../format';
import {
  AppButton,
  ButtonLink,
  Columns,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Menu,
  type MenuItem,
  Page,
  Section,
  Sheet,
  useConfirm,
} from '../../ui';
import { fmtDate } from './common';
import {
  byPosition,
  type Folder,
  groupKey,
  groupRoutines,
  NO_FOLDER,
  type Routine,
  type RoutineGroup,
  useDeleteFolder,
  useDeleteRoutine,
  useFolders,
  useKeepFocus,
  useMove,
  useMoveSession,
  useOpenFolders,
  usePutBack,
  useRoutines,
  useSaveFolder,
  useSchedule,
} from './routines';
import './workout.css';

type Session = Schemas['FitScheduledSession'];

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const sizeText = (r: Routine) =>
  `${plural(r.exercises.length, 'exercise')} · ${plural(
    r.exercises.reduce((n, e) => n + e.sets.length, 0),
    'set',
  )}`;

/** "Today", "Tomorrow", else "Thu, Dec 24". */
const dayName = (d: string, now: string) =>
  d === now ? 'Today' : d === addDays(now, 1) ? 'Tomorrow' : fmtDate(d);
/** The same in the middle of a sentence. */
const dayText = (d: string, now: string) => {
  const name = dayName(d, now);
  return name === 'Today' || name === 'Tomorrow' ? name.toLowerCase() : name;
};

/** The folder whose name is being typed; null for a new one. */
type Naming = { folder: Folder | null };

export function WorkoutPage() {
  const navigate = useNavigate();
  const [naming, setNaming] = useState<Naming | null>(null);
  return (
    <Page
      title="Workout"
      actions={
        <Menu
          label="New"
          className="app-button tonal new-button"
          items={[
            { label: 'New Routine', onPress: () => void navigate({ to: '/fitness/routines/new' }) },
            { label: 'New Folder', onPress: () => setNaming({ folder: null }) },
          ]}
        >
          <Icon name="add" />
          <span className="text">New</span>
        </Menu>
      }
    >
      <Columns>
        <div>
          <Plan />
          <LastDays />
        </div>
        <div>
          <Routines naming={naming} onName={setNaming} />
        </div>
      </Columns>
    </Page>
  );
}

// ── The schedule's next session ──

/** "4 days a week", "3-day rotation"; undefined while loading and with nothing planned. */
function planText(schedule: Schemas['FitSchedule'], routines: readonly Routine[] | undefined) {
  if (!routines) return undefined;
  const planned = schedule.slots.filter((s) => routines.some((r) => r.id === s.routine_id)).length;
  if (planned === 0) return undefined;
  return schedule.mode === 'weekly'
    ? `${plural(planned, 'day')} a week`
    : `${schedule.slots.length}-day rotation`;
}

function Plan() {
  const now = today();
  const schedule = useSchedule();
  const routines = useRoutines().data?.routines;
  const next = useQuery({
    queryKey: ['fitness', 'next', now],
    queryFn: () => unwrap(api.GET('/fitness/v1/schedule/next', { params: { query: { today: now } } })),
  });
  const plan = schedule.data?.schedule;
  const session = next.data?.next;
  const error = schedule.error ?? next.error;
  return (
    <>
      <ErrorText error={error} />
      {!error && (!schedule.data || !next.data) && <Loading />}
      {plan && session && (
        <SessionCard
          session={session}
          mode={plan.mode}
          now={now}
          routine={routines?.find((r) => r.id === session.routine_id)}
        />
      )}
      {plan && next.data && !session && (
        <Section>
          <ListRow title="Nothing planned in the next 4 weeks." />
        </Section>
      )}
      <Section>
        <ListRow title="Log a Workout" to="/fitness/workouts/new" />
        <ListRow
          title={schedule.data && !plan ? 'Plan a Schedule' : 'Schedule'}
          value={plan ? planText(plan, routines) : undefined}
          to="/fitness/schedule"
        />
      </Section>
    </>
  );
}

/** The day a session's move is kept by: when the plan has it due, which can be past. */
const plannedDay = (s: Session) => s.due ?? s.moved_from ?? s.date;

/**
 * Where a moved session goes back to, or null when it can't: weekly, only if
 * its own day isn't past (it would be gone); rotation, today when it's overdue.
 */
function putBackDay(s: Session, mode: Schemas['FitSchedule']['mode'], now: string): string | null {
  if (!s.moved_from) return null;
  if (s.moved_from >= now) return s.moved_from;
  return mode === 'rotation' ? now : null;
}

function SessionCard({
  session,
  mode,
  now,
  routine,
}: {
  session: Session;
  mode: Schemas['FitSchedule']['mode'];
  now: string;
  routine: Routine | undefined;
}) {
  const navigate = useNavigate();
  const [moving, setMoving] = useState(false);
  const putBack = usePutBack();
  const back = putBackDay(session, mode, now);
  const isToday = session.date === now;
  const days = [plannedDay(session), ...(session.moved_from ? [session.moved_from] : [])];
  const items: MenuItem[] = [
    {
      label: 'Move…',
      onPress: () => {
        putBack.reset();
        setMoving(true);
      },
    },
    ...(back
      ? [
          {
            label: `Put Back to ${dayName(back, now)}`,
            onPress: () => {
              if (!putBack.isPending) putBack.mutate(days);
            },
          },
        ]
      : []),
    { label: 'Edit Schedule', section: 1, onPress: () => void navigate({ to: '/fitness/schedule' }) },
  ];
  return (
    <>
      <ErrorText error={putBack.error} />
      <section className="session-card" aria-label="Next Session">
        <div className="session-head">
          <div>
            <p>{dayName(session.date, now)}</p>
            <h2 data-testid="next-session">{session.routine_title}</h2>
            {routine && <p>{sizeText(routine)}</p>}
            {session.moved_from && <p>Moved from {dayText(session.moved_from, now)}</p>}
          </div>
          <Menu label="Session options" items={items}>
            <Icon name="more" />
          </Menu>
        </div>
        <ButtonLink
          kind={isToday ? 'filled' : 'tonal'}
          wide
          to="/fitness/workouts/new"
          search={{
            routine: session.routine_id,
            slot: session.slot,
            // A workout can't be logged for a day to come.
            date: isToday ? session.date : undefined,
          }}
        >
          {isToday ? 'Start Workout' : 'Log Workout'}
        </ButtonLink>
      </section>
      {moving && <MoveSheet session={session} now={now} back={back} onClose={() => setMoving(false)} />}
    </>
  );
}

function MoveSheet({
  session,
  now,
  back,
  onClose,
}: {
  session: Session;
  now: string;
  back: string | null;
  onClose: () => void;
}) {
  const move = useMoveSession();
  const putBack = usePutBack();
  const from = plannedDay(session);
  const choices = Array.from({ length: 8 }, (_, i) => addDays(now, i)).filter((d) => d !== session.date);
  const pick = (to: string) => {
    if (move.isPending || putBack.isPending) return;
    if (to === back) putBack.mutate([from, session.moved_from ?? from], { onSuccess: onClose });
    else move.mutate({ from, to }, { onSuccess: onClose });
  };
  return (
    <Sheet title="Move Session" onClose={onClose}>
      <ErrorText error={move.error ?? putBack.error} />
      <Section footer="Only this session moves; the schedule stays as it is.">
        {choices.map((d) => (
          <ListRow key={d} title={dayName(d, now)} onPress={() => pick(d)} />
        ))}
      </Section>
    </Sheet>
  );
}

function LastDays() {
  const now = today();
  const overview = useQuery({
    queryKey: ['fitness', 'overview', now],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/overview', { params: { query: { today: now } } })),
  });
  if (!overview.data) return <ErrorText error={overview.error} />;
  return (
    <>
      <ErrorText error={overview.error} />
      <Section header="Last 7 Days">
        <ul className="last-days" role="list">
          {overview.data.last_7_days.days.map((d) => (
            <li key={d.date}>
              <span className="letter" aria-hidden="true">
                {fmtDate(d.date)[0]}
              </span>
              <span
                className={`day${d.workouts > 0 ? ' trained' : ''}${d.is_today ? ' today' : ''}`}
                aria-hidden="true"
              >
                {d.workouts > 0 && <Icon name="check" />}
              </span>
              <span className="visually-hidden">
                {d.is_today ? 'Today' : fmtDate(d.date)}:{' '}
                {d.workouts > 0 ? plural(d.workouts, 'workout') : 'no workout'}
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

// ── Routines ──

function Routines({ naming, onName }: { naming: Naming | null; onName: (n: Naming | null) => void }) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const keepFocus = useKeepFocus();
  const routines = useRoutines();
  const folders = useFolders();
  const [filing, setFiling] = useState<Routine | null>(null);
  const move = useMove();
  const deleteRoutine = useDeleteRoutine();
  const deleteFolder = useDeleteFolder();
  const groups = useMemo(
    () =>
      routines.data && folders.data
        ? groupRoutines({ routines: routines.data.routines, folders: folders.data.folders })
        : null,
    [routines.data, folders.data],
  );
  const { open, toggle, openFolder } = useOpenFolders(groups);

  /** The last change's error goes away with the next one. */
  const reset = () => [move, deleteRoutine, deleteFolder].forEach((m) => m.reset());
  const shift = (what: 'routine' | 'folder', id: string, by: -1 | 1) => {
    reset();
    move.mutate({ what, id, by });
  };
  const moveItems = (what: 'routine' | 'folder', id: string, order: readonly { id: string }[]) => [
    { label: 'Move Up', disabled: order[0]?.id === id, onPress: () => shift(what, id, -1) },
    { label: 'Move Down', disabled: order.at(-1)?.id === id, onPress: () => shift(what, id, 1) },
  ];

  const routineItems = (r: Routine, siblings: readonly Routine[]): MenuItem[] => [
    {
      label: 'Edit',
      onPress: () => void navigate({ to: '/fitness/routines/$id', params: { id: r.id } }),
    },
    { label: 'Move to Folder', onPress: () => setFiling(r) },
    ...moveItems('routine', r.id, siblings),
    {
      label: 'Delete Routine',
      destructive: true,
      section: 1,
      onPress: async () => {
        const yes = await confirm({
          title: `Delete “${r.title}”?`,
          message: 'Workouts done from it are kept.',
          action: 'Delete Routine',
          destructive: true,
        });
        if (!yes) return;
        reset();
        keepFocus(r.id);
        deleteRoutine.mutate(r.id);
      },
    },
  ];

  const folderItems = (f: Folder): MenuItem[] => [
    {
      label: 'New Routine',
      onPress: () => void navigate({ to: '/fitness/routines/new', search: { folder: f.id } }),
    },
    { label: 'Rename', onPress: () => onName({ folder: f }) },
    ...moveItems('folder', f.id, byPosition(folders.data?.folders ?? [])),
    {
      label: 'Delete Folder',
      destructive: true,
      section: 1,
      onPress: async () => {
        const yes = await confirm({
          title: `Delete the folder “${f.title}”?`,
          message: 'Its routines are kept.',
          action: 'Delete Folder',
          destructive: true,
        });
        if (!yes) return;
        reset();
        keepFocus(f.id);
        deleteFolder.mutate(f.id);
      },
    },
  ];

  const card = (g: RoutineGroup) => (
    <div className="list">
      {g.routines.map((r) => (
        <RoutineRow key={r.id} routine={r} items={routineItems(r, g.routines)} />
      ))}
      {g.routines.length === 0 && (
        <>
          {!g.folder && <ListRow title="No routines yet." />}
          <ListRow
            title="New Routine"
            to="/fitness/routines/new"
            search={g.folder ? { folder: g.folder.id } : undefined}
          />
        </>
      )}
    </div>
  );

  const changeError = move.error ?? deleteRoutine.error ?? deleteFolder.error;
  const readError = routines.error ?? folders.error;
  return (
    <section className="list-section" aria-labelledby="routines-header">
      <h2 className="list-header" id="routines-header">
        Routines
      </h2>
      <ErrorText error={changeError ?? readError} />
      {!open && !readError && <Loading />}
      {groups && open && !groups.some((g) => g.folder) && card(groups[0]!)}
      {groups && open && groups.some((g) => g.folder) && (
        <div className="folders">
          {groups.map((g) => {
            const key = groupKey(g);
            const isOpen = open.includes(key);
            const title = g.folder?.title ?? 'Not in a Folder';
            return (
              <div key={key}>
                <div className="folder-line" data-row={key}>
                  <h3>
                    <button type="button" aria-expanded={isOpen} onClick={() => toggle(key)}>
                      <Icon name={isOpen ? 'down' : 'forward'} />
                      <span className="name">{title}</span>
                      <span>
                        {g.routines.length}
                        <span className="visually-hidden">
                          {g.routines.length === 1 ? ' routine' : ' routines'}
                        </span>
                      </span>
                    </button>
                  </h3>
                  {g.folder && (
                    <Menu label={`${title} folder options`} items={folderItems(g.folder)}>
                      <Icon name="more" />
                    </Menu>
                  )}
                </div>
                {isOpen && card(g)}
              </div>
            );
          })}
        </div>
      )}
      {naming && (
        <FolderSheet
          folder={naming.folder}
          onSaved={(id) => {
            if (!naming.folder) openFolder(id);
            onName(null);
          }}
          onClose={() => onName(null)}
        />
      )}
      {filing && groups && (
        <FileSheet
          routine={filing}
          groups={groups}
          onPick={(folder) => {
            reset();
            setFiling(null);
            // Its row, or the folder's line when that's closed.
            keepFocus(filing.id, folder ?? NO_FOLDER);
            move.mutate({ what: 'to-folder', id: filing.id, folder });
          }}
          onClose={() => setFiling(null)}
        />
      )}
    </section>
  );
}

function RoutineRow({ routine: r, items }: { routine: Routine; items: MenuItem[] }) {
  return (
    <div className="list-row routine-row" data-testid="routine" data-row={r.id}>
      <Link className="row-text" to="/fitness/routines/$id" params={{ id: r.id }}>
        <span>{r.title}</span>
        <span className="row-detail">{sizeText(r)}</span>
      </Link>
      <ButtonLink to="/fitness/workouts/new" search={{ routine: r.id }} label={`Start ${r.title}`}>
        Start
      </ButtonLink>
      <Menu label={`${r.title} options`} items={items}>
        <Icon name="more" />
      </Menu>
    </div>
  );
}

/** Where a routine can go; the folder it's in is marked. */
function FileSheet({
  routine,
  groups,
  onPick,
  onClose,
}: {
  routine: Routine;
  groups: readonly RoutineGroup[];
  onPick: (folder: string | null) => void;
  onClose: () => void;
}) {
  const home = groups.find((g) => g.routines.some((r) => r.id === routine.id))?.folder?.id ?? null;
  const choices = [
    ...groups.flatMap((g) => (g.folder ? [g.folder] : [])),
    { id: null, title: 'Not in a Folder' },
  ];
  return (
    <Sheet title="Move to Folder" onClose={onClose}>
      <Section header={routine.title}>
        {choices.map((f) =>
          f.id === home ? (
            <ListRow
              key={f.id ?? NO_FOLDER}
              title={f.title}
              trailing={
                <span className="current">
                  <Icon name="check" />
                  <span className="visually-hidden">Current</span>
                </span>
              }
            />
          ) : (
            <ListRow key={f.id ?? NO_FOLDER} title={f.title} onPress={() => onPick(f.id)} />
          ),
        )}
      </Section>
    </Sheet>
  );
}

function FolderSheet({
  folder,
  onSaved,
  onClose,
}: {
  folder: Folder | null;
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  // Kept for the sheet, so trying again after an error doesn't make two.
  const [id] = useState(() => folder?.id ?? newId());
  const [title, setTitle] = useState(folder?.title ?? '');
  const save = useSaveFolder();
  const name = title.trim();
  return (
    <Sheet title={folder ? 'Rename Folder' : 'New Folder'} onClose={onClose}>
      <form
        className="page-body"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!name || save.isPending) return;
          save.mutate({ id, title: name, isNew: !folder }, { onSuccess: () => onSaved(id) });
        }}
      >
        <Section>
          <FieldRow
            label="Name"
            value={title}
            maxLength={200}
            autoComplete="off"
            data-autofocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </Section>
        <ErrorText error={save.error} />
        <AppButton kind="filled" wide type="submit" disabled={!name || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </AppButton>
      </form>
    </Sheet>
  );
}
