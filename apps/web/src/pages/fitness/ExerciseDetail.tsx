import { addDays, CHART_METRICS, type ChartMetric, RECORD_KINDS } from '@macrotracker/shared/fitness';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { Icon } from '../../ui/Icon';
import { today } from '../../format';
import { AppButton, ErrorText, ListRow, Loading, Menu, Page, PickerRow, Section, useConfirm } from '../../ui';
import { LineChart } from '../../ui/charts';
import {
  type FitExercise,
  fmtDate,
  fmtDateYear,
  fmtVolume,
  fmtWeight,
  label,
  readNow,
  RECORD_LABELS,
  recordValue,
  setNames,
  setText,
  useUnits,
} from './common';
import { exerciseQuery, recordsQuery, TYPE_NAME, useDiscard, useExerciseSaved } from './ExerciseEditor';
import { ExerciseMediaView } from './ExerciseMedia';
import { equipmentName } from './ExercisePicker';
import { dayLabel } from './historyDates';
import './editors.css';
import './history.css';
import './exercises.css';

type Records = Schemas['FitExerciseRecords'];

const BACK = { to: '/fitness/exercises', label: 'Exercises' } as const;

/** A pinned note being typed. The page keeps it, as crossing 1,200 px puts the exercise in another place. */
export type NoteDraft = RefObject<{ id: string; base: string; text: string } | null>;

/** An exercise: a page of its own, or `beside` the list, which then has the page's title. */
export function ExerciseDetail({
  id,
  beside,
  draft,
  onEdit,
}: {
  id: string;
  beside?: boolean;
  draft: NoteDraft;
  onEdit: () => void;
}) {
  const confirm = useConfirm();
  const exercise = useQuery(exerciseQuery(id));
  const records = useQuery(recordsQuery(id));
  const saved = useExerciseSaved();
  const archive = useMutation({
    mutationFn: async ({ exercise: e, archived }: { exercise: FitExercise; archived: boolean }) => {
      const params = { path: { id } };
      if (!archived) {
        return unwrap(api.PATCH('/fitness/v1/exercises/{id}', { params, body: { archived } }));
      }
      await unwrap(api.DELETE('/fitness/v1/exercises/{id}', { params }));
      return { ...e, archived };
    },
    onSuccess: saved,
  });
  const e = exercise.data;

  // Archive and Restore take the control that had the focus away.
  const archived = e?.archived;
  const before = useRef(archived);
  useEffect(() => {
    const changed = before.current !== undefined && before.current !== archived;
    before.current = archived;
    if (changed && (!document.activeElement || document.activeElement === document.body)) {
      document.querySelector<HTMLElement>(beside ? '.pane-head h2' : 'main h1')?.focus();
    }
  }, [archived, beside]);

  if (!e) {
    const waiting = exercise.error ? (
      <ErrorText error={exercise.error} />
    ) : (
      <Loading label="Loading the exercise" />
    );
    return beside ? (
      waiting
    ) : (
      <Page title="Exercise" back={BACK}>
        {waiting}
      </Page>
    );
  }

  const ask = async () => {
    const yes = await confirm({
      title: `Archive “${e.title}”?`,
      message:
        'It won’t be listed to add to workouts and routines any more. Its history stays, and you can restore it.',
      action: 'Archive',
    });
    if (yes) archive.mutate({ exercise: e, archived: true });
  };
  const items = [
    ...(e.is_custom ? [{ label: 'Edit', onPress: onEdit }] : []),
    ...(e.archived ? [] : [{ label: 'Archive', disabled: archive.isPending, onPress: () => void ask() }]),
  ];
  const actions = items.length > 0 && (
    <Menu label="Exercise options" items={items}>
      <Icon name="more" />
    </Menu>
  );
  const sessions = records.data?.sessions;
  const about = (
    <p className="workout-date">
      {[
        label(e.primary_muscle),
        equipmentName(e.equipment),
        ...(e.is_custom ? ['Custom'] : []),
        ...(sessions === undefined ? [] : [sessions === 1 ? '1 session' : `${sessions} sessions`]),
      ].join(' · ')}
    </p>
  );
  const body = (
    <>
      <ErrorText error={archive.error ?? exercise.error} />
      {e.archived && (
        <Section footer="Archived: it isn’t listed to add to workouts and routines.">
          <ListRow
            title="Restore Exercise"
            action
            onPress={() => {
              if (!archive.isPending) archive.mutate({ exercise: e, archived: false });
            }}
          />
        </Section>
      )}
      <ExerciseMediaView media={e.media} title={e.title} />
      <Bests records={records.data} error={records.error} />
      {records.data && <Chart id={id} records={records.data} />}
      <StrengthLevel id={id} />
      <PinnedNote exercise={e} draft={draft} />
      {e.instructions.length > 0 && (
        <Section header="How To">
          <ol className="ex-steps">
            {e.instructions.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </Section>
      )}
      <Section header="About">
        <ListRow title="Main Muscle" detail={label(e.primary_muscle)} />
        <ListRow title="Secondary Muscles" detail={e.secondary_muscles.map(label).join(', ') || 'None'} />
        <ListRow title="Equipment" detail={equipmentName(e.equipment)} />
        <ListRow title="How It’s Logged" detail={TYPE_NAME[e.type]} />
      </Section>
      <History id={id} />
    </>
  );
  if (beside) {
    return (
      <div className="workout-body">
        <div className="pane-head">
          <div>
            <h2 tabIndex={-1}>{e.title}</h2>
            {about}
          </div>
          {actions && <div className="page-actions">{actions}</div>}
        </div>
        {body}
      </div>
    );
  }
  return (
    <Page title={e.title} back={BACK} actions={actions}>
      {about}
      {body}
    </Page>
  );
}

/** The all-time records, and the heaviest weight for each rep count. */
function Bests({ records, error }: { records?: Records; error: Error | null }) {
  const units = useUnits();
  const date = today();
  const held = RECORD_KINDS.flatMap((kind) => {
    const h = records?.records[kind];
    return h ? [{ kind, ...h }] : [];
  });
  return (
    <>
      <ErrorText error={error} />
      {!records && !error && <Loading label="Loading the records" />}
      {records && (
        <Section header="Personal Records">
          {held.map((h) => (
            <ListRow
              key={h.kind}
              testId="record"
              title={RECORD_LABELS[h.kind]}
              detail={[
                // The set behind it, when the value doesn't say it all.
                ...(h.weight_kg && h.reps
                  ? [setText({ ...h, duration_s: null, distance_m: null }, units)]
                  : []),
                dayLabel(h.local_date, date),
              ].join(' · ')}
              value={recordValue(h.kind, h.value, units)}
              to="/fitness/workouts/$id"
              params={{ id: h.workout_id }}
            />
          ))}
          {held.length === 0 && (
            <ListRow title="No records yet. Finish a set of this exercise and its bests show here." />
          )}
        </Section>
      )}
      {records && records.set_records.length > 0 && (
        <Section header="Set Records" footer="The heaviest weight for each rep count.">
          {records.set_records.map((s) => (
            <ListRow
              key={s.reps}
              title={`${s.reps} ${s.reps === 1 ? 'rep' : 'reps'}`}
              detail={dayLabel(s.local_date, date)}
              value={fmtWeight(s.weight_kg, units.unit_weight)}
              to="/fitness/workouts/$id"
              params={{ id: s.workout_id }}
            />
          ))}
        </Section>
      )}
    </>
  );
}

const RANGES = [
  { value: '3m', label: '3 Months', days: 91 },
  { value: '1y', label: 'Year', days: 365 },
  { value: 'all', label: 'All Time', days: null },
] as const;

function Chart({ id, records: { records } }: { id: string; records: Records }) {
  const units = useUnits();
  const [chosen, setChosen] = useState<ChartMetric | null>(null);
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>('1y');
  // A measure with a session to show has a record, too.
  const metrics = CHART_METRICS.filter((m) => records[m === 'total_reps' ? 'most_reps' : m]);
  const metric = chosen && metrics.includes(chosen) ? chosen : records.e1rm ? 'e1rm' : metrics[0];
  const date = today();
  const days = RANGES.find((r) => r.value === range)!.days;
  const from = days ? addDays(date, -days) : undefined;
  const chart = useQuery({
    queryKey: ['fitness', 'chart', id, metric, from],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/exercises/{id}/chart', {
          params: { path: { id }, query: { metric: metric!, ...(from ? { from, to: date } : {}) } },
        }),
      ),
    enabled: !!metric,
    placeholderData: keepPreviousData,
  });
  if (!metric) return null;
  // What came, which may still be the measure before.
  const { data } = chart;
  return (
    <Section header="Chart">
      <PickerRow
        title="Measure"
        value={metric}
        options={metrics.map((value) => ({ value, label: RECORD_LABELS[value] }))}
        onChange={setChosen}
      />
      <PickerRow title="Range" value={range} options={RANGES} onChange={setRange} />
      <div>
        <ErrorText error={chart.error} />
        {!data && !chart.error && <Loading label="Loading the chart" />}
        {data && (
          <LineChart
            name={RECORD_LABELS[data.metric]}
            points={data.points.map((p) => ({
              key: p.workout_id,
              label:
                p.local_date.slice(0, 4) === date.slice(0, 4)
                  ? fmtDate(p.local_date).slice(5)
                  : fmtDateYear(p.local_date),
              value: p.value,
            }))}
            format={(v) => recordValue(data.metric, v, units)}
          />
        )}
      </div>
    </Section>
  );
}

function StrengthLevel({ id }: { id: string }) {
  const units = useUnits();
  const strength = useQuery({
    queryKey: ['fitness', 'strength', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/exercises/{id}/strength-level', { params: { path: { id } } })),
  });
  const s = strength.data;
  if (!s) return <ErrorText error={strength.error} />;
  // Only the squat, bench press and deadlift have standards.
  if (!s.lift) return null;
  const weight = (kg: number) => fmtWeight(kg, units.unit_weight);
  const missing = [...(s.sex ? [] : ['your sex']), ...(s.body_weight_kg ? [] : ['a weigh-in'])];
  if (!s.best || missing.length > 0) {
    return (
      <Section header="Strength Level">
        <ListRow
          title={
            s.best
              ? `Add ${missing.join(' and ')} in MacroTracker to see your level.`
              : 'Log a set of 1 to 12 reps to see your level.'
          }
        />
      </Section>
    );
  }
  const reached = s.thresholds.findIndex((t) => t.level === s.level);
  return (
    <Section
      header="Strength Level"
      footer={`Against open strength standards for your sex, age and body weight, not other users.${
        s.age === null ? ' Add your birth date in MacroTracker to count your age.' : ''
      }`}
    >
      <ListRow
        title={s.level ? label(s.level) : 'Below beginner'}
        detail={
          <>
            Best 1RM {weight(s.best.e1rm_kg)}
            {s.ratio !== null && ` · ${s.ratio.toFixed(2)} × body weight`}
            {s.next && (
              <>
                <br />
                Next: {label(s.next.level)} at {weight(s.next.kg)}
              </>
            )}
          </>
        }
      />
      {s.thresholds.map((t, i) => (
        <ListRow
          key={t.level}
          title={label(t.level)}
          detail={i <= reached && 'Reached'}
          value={weight(t.kg)}
        />
      ))}
    </Section>
  );
}

function PinnedNote({ exercise, draft }: { exercise: FitExercise; draft: NoteDraft }) {
  const [editing, setEditing] = useState(() => draft.current?.id === exercise.id);
  const row = useRef<HTMLButtonElement>(null);
  const edited = useRef(false);
  useEffect(() => {
    if (!editing && edited.current) row.current?.focus();
    edited.current = editing;
  }, [editing]);
  return (
    <Section header="Pinned Note" footer="Shown on this exercise every session, like “seat at 4”.">
      {editing ? (
        <NoteEditor
          id={exercise.id}
          draft={draft}
          onClose={() => {
            draft.current = null;
            setEditing(false);
          }}
        />
      ) : (
        <button
          ref={row}
          type="button"
          className={`list-row${exercise.pinned_note ? '' : ' action'}`}
          data-testid="pinned-note"
          onClick={() => setEditing(true)}
        >
          <span className="row-text ex-note">{exercise.pinned_note || 'Add a Note'}</span>
          {exercise.pinned_note && <span className="row-value">Edit</span>}
        </button>
      )}
    </Section>
  );
}

function NoteEditor({ id, draft, onClose }: { id: string; draft: NoteDraft; onClose: () => void }) {
  const exercise = useQuery({ ...exerciseQuery(id), refetchOnMount: 'always' });
  const now = readNow(exercise);
  if (!now && !draft.current) return <Loading label="Loading the note" />;
  return <NoteForm id={id} note={now?.pinned_note ?? ''} draft={draft} onClose={onClose} />;
}

function NoteForm({
  id,
  note,
  draft,
  onClose,
}: {
  id: string;
  note: string;
  draft: NoteDraft;
  onClose: () => void;
}) {
  const [base] = useState(() => draft.current?.base ?? note);
  const [text, setText] = useState(() => draft.current?.text ?? base);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const discard = useDiscard(text !== base);
  const saved = useExerciseSaved();
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PATCH('/fitness/v1/exercises/{id}', {
          params: { path: { id } },
          body: { pinned_note: text.trim() || null },
        }),
      ),
    onSuccess: saved,
  });
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (save.isPending) return;
        if (text === base) onClose();
        else save.mutate(undefined, { onSuccess: onClose });
      }}
    >
      <textarea
        ref={field}
        className="text-area"
        aria-label="Pinned note"
        maxLength={500}
        value={text}
        readOnly={save.isPending}
        onChange={(e) => {
          setText(e.target.value);
          draft.current = { id, base, text: e.target.value };
        }}
      />
      <ErrorText error={save.error} />
      <div className="ex-note-actions">
        <AppButton onClick={() => void discard().then((yes) => yes && onClose())}>Cancel</AppButton>
        <AppButton type="submit">{save.isPending ? 'Saving…' : 'Save'}</AppButton>
      </div>
    </form>
  );
}

function History({ id }: { id: string }) {
  const units = useUnits();
  const date = today();
  const history = useInfiniteQuery({
    queryKey: ['fitness', 'history', id],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/fitness/v1/exercises/{id}/history', {
          params: { path: { id }, query: { limit: 10, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
  const sessions = history.data?.pages.flatMap((p) => p.sessions);
  const list = useRef<HTMLDivElement>(null);
  // Older Sessions had the focus and went with the last page: on to the first one it brought.
  const next = useRef<number | null>(null);
  const shown = sessions?.length ?? 0;
  useEffect(() => {
    if (next.current === null || shown <= next.current) return;
    if (!document.activeElement || document.activeElement === document.body) {
      list.current?.querySelectorAll<HTMLElement>('.ex-session h3 a')[next.current]?.focus();
    }
    next.current = null;
  }, [shown]);
  return (
    <div className="history-list" ref={list}>
      {!sessions && !history.error && <Loading label="Loading the history" />}
      {sessions && (
        <Section header="History">
          {sessions.length === 0 && <ListRow title="Not done yet." />}
          {sessions.map((s) => {
            const names = setNames(s.sets);
            return (
              <div className="workout-exercise ex-session" key={s.workout_id} data-testid="history-session">
                <h3>
                  <Link to="/fitness/workouts/$id" params={{ id: s.workout_id }}>
                    {s.title}
                  </Link>
                </h3>
                <p>
                  {dayLabel(s.local_date, date)}
                  {s.volume_kg > 0 && ` · ${fmtVolume(s.volume_kg, units.unit_weight)}`}
                  {s.best_e1rm_kg !== null && ` · 1RM ${fmtWeight(s.best_e1rm_kg, units.unit_weight)}`}
                </p>
                <ol className="set-lines">
                  {s.sets.map((x, i) => (
                    <li key={x.id}>
                      <span className="tag" aria-hidden="true">
                        {names[i]!.tag}
                      </span>
                      <span className="values">
                        <span className="visually-hidden">{names[i]!.name}: </span>
                        {setText(x, units)}
                        <span className="secondary">
                          {x.rpe !== null && ` · RPE ${x.rpe}`}
                          {x.rir !== null && ` · ${x.rir} RIR`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
                {s.prs.length > 0 && <p>{s.prs.map((k) => RECORD_LABELS[k]).join(' · ')}</p>}
              </div>
            );
          })}
        </Section>
      )}
      <ErrorText error={history.error} />
      {history.hasNextPage && (
        <AppButton
          wide
          onClick={() => {
            if (history.isFetchingNextPage) return;
            next.current = shown;
            void history.fetchNextPage();
          }}
        >
          {history.isFetchingNextPage ? 'Loading…' : 'Older Sessions'}
        </AppButton>
      )}
    </div>
  );
}
