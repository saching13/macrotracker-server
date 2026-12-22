import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../ui/Icon';
import { AppButton, ErrorText, ListRow, Loading, Page, Section, Segmented } from '../../ui';
import { type FitExercise, label } from './common';
import { ExerciseDetail, type NoteDraft } from './ExerciseDetail';
import { ExerciseSheet } from './ExerciseEditor';
import { ExerciseThumb } from './ExerciseMedia';
import {
  equipmentName,
  type ExerciseFilter,
  ExerciseFilterFields,
  NO_FILTER,
  useExercises,
} from './ExercisePicker';
import './history.css';
import './exercises.css';

/** Room for the list and an exercise side by side, as in History. */
const WIDE = '(min-width: 1200px)';
const watchWide = (changed: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const useWide = () => useSyncExternalStore(watchWide, () => window.matchMedia(WIDE).matches);

const VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'custom', label: 'Custom' },
  { value: 'archived', label: 'Archived' },
] as const;
interface Filters extends ExerciseFilter {
  view: (typeof VIEWS)[number]['value'];
  /** How many of the catalog's to list. */
  shown: number;
}
const PAGE = 100;
const NONE: Filters = { ...NO_FILTER, view: 'all', shown: PAGE };
/** The most the server lists at once. */
const MOST = 1000;

/** The filters, still there when a workout was opened from an exercise; only in memory, and gone at sign-out. */
function useFilters() {
  const qc = useQueryClient();
  const key = ['exercise-filters'];
  // Nothing observes them, so they'd be dropped after five minutes.
  qc.setQueryDefaults(key, { gcTime: Infinity });
  const [filters, setFilters] = useState(() => qc.getQueryData<Filters>(key) ?? NONE);
  const change = (patch: Partial<Filters>) => {
    const next = { ...filters, shown: PAGE, ...patch };
    qc.setQueryData(key, next);
    setFilters(next);
  };
  return [filters, change] as const;
}

/** The list at /fitness/exercises and an exercise at /fitness/exercises/$id: side by side when there's room. */
export function ExercisesPage() {
  const { id } = useParams({ strict: false });
  const wide = useWide();
  const [filters, change] = useFilters();
  // Which exercise the form is for (none: a new one), and the address it was opened at: Back closes it.
  const [form, setForm] = useState<{ edits?: string; at?: string } | null>(null);
  if (form && form.at !== id) setForm(null);
  const draft: NoteDraft = useRef(null);
  // Left for another exercise, which asked first: that note is dropped.
  useEffect(() => {
    if (draft.current?.id !== id) draft.current = null;
  }, [id]);

  const detail = id && (
    <ExerciseDetail
      key={id}
      id={id}
      beside={wide}
      draft={draft}
      onEdit={() => setForm({ edits: id, at: id })}
    />
  );
  return (
    <>
      {!wide && detail ? (
        detail
      ) : (
        <Page
          title="Exercises"
          actions={
            <AppButton kind="filled" onClick={() => setForm({ at: id })}>
              <Icon name="add" />
              New Exercise
            </AppButton>
          }
        >
          {wide ? (
            <div className="history-split">
              <ExerciseList filters={filters} onChange={change} current={id} wide />
              {detail ? (
                // A new pane for each exercise, so it starts at the top.
                <section
                  className="history-pane"
                  aria-label="Exercise"
                  key={id}
                  data-scroll-restoration-id={`exercise-${id}`}
                >
                  {detail}
                </section>
              ) : (
                <Section>
                  <ListRow title="Choose an exercise to see its records and history." />
                </Section>
              )}
            </div>
          ) : (
            <ExerciseList filters={filters} onChange={change} />
          )}
        </Page>
      )}
      {form && (
        <ExerciseSheet
          id={form.edits}
          onClose={() => setForm(null)}
          onSaved={() => {
            // A new one shows, whatever the list was filtered to.
            if (!form.edits) change(NONE);
            setForm(null);
          }}
        />
      )}
    </>
  );
}

function ExerciseList({
  filters,
  onChange,
  current,
  wide = false,
}: {
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
  current?: string;
  wide?: boolean;
}) {
  const { view, shown } = filters;
  const archived = view === 'archived';
  const catalog = view !== 'custom';
  const own = useExercises({ ...filters, custom: true, archived }, MOST);
  // One more than is listed says whether there are more. The server mixes archived ones in with the
  // rest, so finding them takes the whole catalog.
  const rest = useExercises({ ...filters, custom: false, archived }, archived ? MOST : shown + 1, catalog);

  const error = own.error ?? (catalog ? rest.error : null);
  const pending = own.isPending || (catalog && rest.isPending);
  const settled = !pending && !own.isPlaceholderData && !(catalog && rest.isPlaceholderData);
  const more =
    view === 'all' && (rest.found > shown || (shown > PAGE && (rest.isPlaceholderData || !rest.data)));
  const inView = (e: FitExercise) => e.archived === archived;
  const mine = own.exercises.filter(inView);
  const others = catalog
    ? rest.exercises.filter(inView).slice(0, more ? Math.min(shown, rest.found - 1) : undefined)
    : [];
  const count = mine.length + others.length;
  const narrowed = filters.q.trim() !== '' || filters.muscle !== '' || filters.equipment !== '';

  const list = useRef<HTMLDivElement>(null);
  // Show More had the focus and went with the last exercises: on to the first one it brought.
  const next = useRef<number | null>(null);
  useEffect(() => {
    if (next.current === null || !settled) return;
    if (!document.activeElement || document.activeElement === document.body) {
      list.current?.querySelectorAll<HTMLElement>('a.list-row')[next.current]?.focus();
    }
    next.current = null;
  }, [settled]);

  const section = (header: string, exercises: FitExercise[]) =>
    exercises.length > 0 && (
      <Section header={header}>
        {exercises.map((e) => (
          <Link
            key={e.id}
            className="list-row"
            to="/fitness/exercises/$id"
            params={{ id: e.id }}
            // Beside it the list keeps its place; an exercise on its own page starts at the top.
            resetScroll={!wide}
            aria-current={e.id === current ? 'page' : undefined}
            data-testid="exercise-row"
          >
            <ExerciseThumb media={e.media} />
            <span className="row-text">
              <span>{e.title}</span>
              <span className="row-detail">
                {label(e.primary_muscle)} · {equipmentName(e.equipment)}
              </span>
            </span>
          </Link>
        ))}
      </Section>
    );

  return (
    <div className="history-list" ref={list}>
      <div className="ex-filters">
        <ExerciseFilterFields filter={filters} onChange={onChange} />
        <Segmented
          label="Which exercises"
          value={view}
          options={VIEWS}
          onChange={(v) => onChange({ view: v })}
        />
        <p className="note" role="status" aria-busy={!settled} data-testid="exercise-count">
          {!pending &&
            (count > 0 || settled) &&
            [
              more ? `First ${count} exercises` : count === 1 ? '1 exercise' : `${count} exercises`,
              ...(filters.muscle ? [label(filters.muscle)] : []),
              ...(filters.equipment ? [equipmentName(filters.equipment)] : []),
              ...(view === 'all' ? [] : [view === 'custom' ? 'Custom' : 'Archived']),
            ].join(' · ')}
        </p>
      </div>
      <ErrorText error={error} />
      {!pending && archived && section('Archived', [...mine, ...others])}
      {!pending && !archived && section('My Exercises', mine)}
      {!pending && !archived && section('All Exercises', others)}
      {count === 0 && !settled && !error && <Loading label="Loading the exercises" />}
      {count === 0 && settled && !error && (
        <Section>
          <ListRow
            title={
              narrowed
                ? 'No exercises match.'
                : archived
                  ? 'No archived exercises.'
                  : view === 'custom'
                    ? 'No exercises of your own yet.'
                    : 'No exercises yet.'
            }
          />
        </Section>
      )}
      {more && !pending && (
        <AppButton
          wide
          onClick={() => {
            if (rest.isPlaceholderData) return;
            next.current = count;
            if (rest.isError) void rest.refetch();
            else onChange({ shown: shown + PAGE });
          }}
        >
          {rest.isPlaceholderData || rest.isFetching ? 'Loading…' : 'Show More'}
        </AppButton>
      )}
    </div>
  );
}
