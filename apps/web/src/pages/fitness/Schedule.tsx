import { addDays, type WeekStart } from '@macrotracker/shared/fitness';
import { useMutation } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { api, newId, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../components/ui';
import { today, weekdayName } from '../../format';
import {
  AppButton,
  Editor,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Menu,
  PickerRow,
  Section,
  Segmented,
  useLeave,
} from '../../ui';
import { fmtDate, moveItem, useInvalidateFitness } from './common';
import {
  type Routine,
  useKeepFocus,
  useMoveSession,
  useRoutines,
  useSchedule,
  useUndoMove,
} from './routines';
import './workout.css';

/** The most days a rotation can have, as on the phone. */
const MAX_DAYS = 64;
/** The choice for a day without a routine. */
const REST = 'rest';
/** Earlier dates are ones still being typed. */
const FIRST_DAY = '1900-01-01';

const MODES = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'rotation', label: 'Rotation' },
] as const;
const WEEK_STARTS = [
  { value: 'mon', label: 'Monday' },
  { value: 'sun', label: 'Sunday' },
] as const;
const WEEKDAYS: Record<WeekStart, number[]> = {
  mon: [1, 2, 3, 4, 5, 6, 7],
  sun: [7, 1, 2, 3, 4, 5, 6],
};

/** Both plans, so switching loses nothing; the one shown is saved. A routine is its id, or null for rest. */
interface Draft {
  mode: 'weekly' | 'rotation';
  week_start: WeekStart;
  /** By weekday, 1 (Monday) to 7. */
  weekly: Record<number, string | null>;
  rotation: { key: string; routine: string | null }[];
}

function toDraft(s: Schemas['FitSchedule'] | null): Draft {
  const slots = [...(s?.slots ?? [])].sort((a, b) => a.slot - b.slot);
  return {
    mode: s?.mode ?? 'weekly',
    week_start: s?.week_start ?? 'mon',
    weekly: Object.fromEntries(
      WEEKDAYS.mon.map((d) => [
        d,
        (s?.mode === 'weekly' && slots.find((x) => x.slot === d)?.routine_id) || null,
      ]),
    ),
    rotation: s?.mode === 'rotation' ? slots.map((x) => ({ key: `s${x.slot}`, routine: x.routine_id })) : [],
  };
}

/** The draft with a day whose routine was deleted as a rest day. */
function withoutGone(d: Draft, routines: readonly Routine[]): Draft {
  const known = (id: string | null) => (routines.some((r) => r.id === id) ? id : null);
  return {
    ...d,
    weekly: Object.fromEntries(WEEKDAYS.mon.map((day) => [day, known(d.weekly[day] ?? null)])),
    rotation: d.rotation.map((x) => ({ ...x, routine: known(x.routine) })),
  };
}

const toBody = (d: Draft) => ({
  mode: d.mode,
  week_start: d.week_start,
  slots:
    d.mode === 'weekly'
      ? WEEKDAYS.mon.flatMap((slot) => {
          const routine_id = d.weekly[slot];
          return routine_id ? [{ slot, routine_id }] : [];
        })
      : d.rotation.map((x, slot) => ({ slot, routine_id: x.routine })),
});

const contents = (d: Draft) =>
  JSON.stringify([d.mode, d.week_start, d.weekly, d.rotation.map((x) => x.routine)]);

export function SchedulePage() {
  const schedule = useSchedule();
  const routines = useRoutines();
  const error = schedule.error ?? routines.error;
  if (!schedule.data || !routines.data) {
    return (
      <Editor
        title="Schedule"
        dirty={false}
        canSave={false}
        onSave={() => {}}
        cancelTo="/fitness"
        error={error}
      >
        {!error && <Loading />}
      </Editor>
    );
  }
  return <ScheduleEditor view={schedule.data} routines={routines.data.routines} error={error} />;
}

function ScheduleEditor({
  view,
  routines,
  error,
}: {
  view: Schemas['FitScheduleView'];
  routines: readonly Routine[];
  error: Error | null;
}) {
  const leave = useLeave('/fitness');
  const keepFocus = useKeepFocus();
  // Null until something is changed: a refresh then shows what's new, and never undoes a change.
  const [changed, setChanged] = useState<Draft | null>(null);
  const saved = useMemo(() => withoutGone(toDraft(view.schedule), routines), [view.schedule, routines]);
  const draft = changed ? withoutGone(changed, routines) : saved;
  const edit = (f: (d: Draft) => Partial<Draft>) =>
    setChanged((c) => {
      const d = c ?? saved;
      return { ...d, ...f(d) };
    });
  const save = useMutation({
    mutationFn: () => unwrap(api.PUT('/fitness/v1/schedule', { body: toBody(draft) })),
    onSuccess: useInvalidateFitness(),
  });

  // Dates typed under Moved Sessions but not sent: Save plans the week, it doesn't move a session.
  const [move, setMove] = useState({ from: '', to: '' });
  const [unsent, setUnsent] = useState(false);
  const moving = !!(move.from || move.to);
  const planned = contents(draft) !== contents(saved);
  const onSave = () => {
    setUnsent(moving);
    if (moving) return;
    if (planned) save.mutate(undefined, { onSuccess: leave });
    else leave();
  };

  const choices = [...routines.map((r) => ({ value: r.id, label: r.title })), { value: REST, label: 'Rest' }];
  const routineOf = (choice: string) => (choice === REST ? null : choice);
  const noRoutines =
    routines.length === 0 ? 'Make a routine first: a schedule plans your routines.' : undefined;
  const { rotation } = draft;

  return (
    <Editor
      title="Schedule"
      dirty={planned || moving}
      busy={save.isPending}
      onSave={onSave}
      cancelTo="/fitness"
      error={
        save.error ??
        error ??
        (unsent && moving
          ? 'A session you typed the dates for hasn’t been moved. Press Move, or clear the dates.'
          : null)
      }
    >
      <div className="page-body narrow">
        <Segmented
          label="Schedule type"
          value={draft.mode}
          options={MODES}
          onChange={(mode) => edit(() => ({ mode }))}
        />
        <Section>
          <PickerRow
            title="Week Starts On"
            value={draft.week_start}
            options={WEEK_STARTS}
            onChange={(week_start) => edit(() => ({ week_start }))}
          />
        </Section>
        {draft.mode === 'weekly' ? (
          <Section header="Week" footer={noRoutines ?? 'The same routine on the same weekday each week.'}>
            {WEEKDAYS[draft.week_start].map((day) => (
              <PickerRow
                key={day}
                title={weekdayName(day)}
                value={draft.weekly[day] ?? REST}
                options={choices}
                onChange={(c) => edit((d) => ({ weekly: { ...d.weekly, [day]: routineOf(c) } }))}
              />
            ))}
          </Section>
        ) : (
          <Section
            header="Rotation"
            footer={
              noRoutines ??
              'Routines in order, one day each; the next one is due the day after the last one you did.'
            }
          >
            {rotation.map(({ key, routine }, i) => (
              <div className="day-row" key={key} data-row={key}>
                <PickerRow
                  title={`Day ${i + 1}`}
                  value={routine ?? REST}
                  options={choices}
                  onChange={(c) =>
                    edit((d) => ({
                      rotation: d.rotation.map((x) => (x.key === key ? { ...x, routine: routineOf(c) } : x)),
                    }))
                  }
                />
                <Menu
                  label={`Day ${i + 1} options`}
                  items={[
                    {
                      label: 'Move Up',
                      disabled: i === 0,
                      onPress: () => edit((d) => ({ rotation: moveItem(d.rotation, i, -1) })),
                    },
                    {
                      label: 'Move Down',
                      disabled: i === rotation.length - 1,
                      onPress: () => edit((d) => ({ rotation: moveItem(d.rotation, i, 1) })),
                    },
                    {
                      label: 'Remove Day',
                      destructive: true,
                      section: 1,
                      onPress: () => {
                        const beside = rotation[i + 1] ?? rotation[i - 1];
                        keepFocus(...(beside ? [beside.key] : []));
                        edit((d) => ({ rotation: d.rotation.filter((x) => x.key !== key) }));
                      },
                    },
                  ]}
                >
                  <Icon name="more" />
                </Menu>
              </div>
            ))}
            {rotation.length < MAX_DAYS ? (
              <ListRow
                title="Add Day"
                action
                onPress={() =>
                  edit((d) => ({
                    rotation: [...d.rotation, { key: newId(), routine: routines[0]?.id ?? null }],
                  }))
                }
              />
            ) : (
              <ListRow title={`A rotation has at most ${MAX_DAYS} days.`} />
            )}
          </Section>
        )}
        {view.schedule && <MovedSessions moves={view.moves} dates={move} onDates={setMove} />}
      </div>
    </Editor>
  );
}

/** One-off moves. They're saved at once, apart from the plan above. */
function MovedSessions({
  moves,
  dates: { from, to },
  onDates,
}: {
  moves: readonly Schemas['FitScheduleMove'][];
  dates: { from: string; to: string };
  onDates: (d: { from: string; to: string }) => void;
}) {
  const keepFocus = useKeepFocus();
  const button = useRef<HTMLButtonElement>(null);
  const move = useMoveSession();
  const undo = useUndoMove();
  const recent = moves.filter((m) => m.from_date >= addDays(today(), -30));
  return (
    <>
      <Section
        header="Moved Sessions"
        footer="Moving a session changes that one day, not the plan. It’s saved at once."
      >
        {recent.map((m, i) => {
          const text = `${fmtDate(m.from_date)} → ${fmtDate(m.to_date)}`;
          return (
            <div className="list-row" key={m.id} data-row={m.id}>
              <span className="row-text">{text}</span>
              <AppButton
                aria-label={`Undo ${text}`}
                onClick={() => {
                  if (undo.isPending && undo.variables === m.id) return;
                  const beside = recent[i + 1] ?? recent[i - 1];
                  move.reset();
                  keepFocus(m.id, ...(beside ? [beside.id] : []));
                  undo.mutate(m.id);
                }}
              >
                Undo
              </AppButton>
            </div>
          );
        })}
        <FieldRow
          label="From"
          type="date"
          value={from}
          onChange={(e) => onDates({ from: e.target.value, to })}
        />
        <FieldRow label="To" type="date" value={to} onChange={(e) => onDates({ from, to: e.target.value })} />
        <div className="list-row">
          <AppButton
            ref={button}
            disabled={from < FIRST_DAY || to < FIRST_DAY || from === to}
            onClick={() => {
              if (move.isPending) return;
              undo.reset();
              move.mutate(
                { from, to },
                {
                  onSuccess: (id) => {
                    onDates({ from: '', to: '' });
                    // Without dates the button is disabled, which would lose the focus: on to the new row.
                    if (document.activeElement === button.current) {
                      button.current?.blur();
                      keepFocus(id);
                    }
                  },
                },
              );
            }}
          >
            {move.isPending ? 'Moving…' : 'Move'}
          </AppButton>
        </div>
      </Section>
      <ErrorText error={move.error ?? undo.error} />
    </>
  );
}
