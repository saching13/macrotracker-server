import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import {
  AppButton,
  ErrorText,
  FieldRow,
  ListRow,
  Loading,
  Page,
  PickerRow,
  Section,
  Sheet,
  useUnsaved,
} from '../../ui';
import { browserZone, label, useInvalidateFitness } from './common';
import { ExercisePicker } from './ExercisePicker';
import './import.css';

type Job = Schemas['FitImportJob'];
type Source = 'hevy' | 'hevy-csv' | 'strong' | 'fitnotes';

const SOURCES: { value: Source; label: string; help: string }[] = [
  {
    value: 'hevy',
    label: 'Hevy (API Key)',
    help: 'Hevy Pro: Settings → Developer → API key. Used once, never stored.',
  },
  {
    value: 'hevy-csv',
    label: 'Hevy CSV',
    help: 'Hevy: Settings → Export & Import Data → Export workouts. Also re-imports our own CSV export.',
  },
  { value: 'strong', label: 'Strong CSV', help: 'Strong: Settings → Export Strong Data.' },
  { value: 'fitnotes', label: 'FitNotes CSV', help: 'FitNotes: Settings → Spreadsheet Export.' },
];

const WEIGHT_UNITS = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const;

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Each step takes away the button that had the focus: on to the title. */
function useRefocus(step: string | undefined) {
  const before = useRef(step);
  useEffect(() => {
    if (before.current === step) return;
    before.current = step;
    if (!document.activeElement || document.activeElement === document.body) {
      document.querySelector<HTMLElement>('main h1')?.focus();
    }
  }, [step]);
}

/** Moving in from Hevy, Strong or FitNotes: preview → check how the exercises match → import. And export. */
export function ImportPage() {
  const { job } = useSearch({ from: '/fitness/import' });
  const navigate = useNavigate();
  useRefocus(job);
  const show = (id?: string) =>
    void navigate({ to: '/fitness/import', search: id ? { job: id } : {}, replace: true });
  return (
    <Page title="Import and Export" back={{ to: '/fitness/settings', label: 'Settings' }} narrow>
      {job ? <JobView key={job} id={job} onDone={() => show()} /> : <StartImport onStarted={show} />}
      <Export />
    </Page>
  );
}

function StartImport({ onStarted }: { onStarted: (id: string) => void }) {
  const [source, setSource] = useState<Source>('hevy-csv');
  const [key, setKey] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [weightUnit, setWeightUnit] = useState<'kg' | 'lb'>('kg');
  const [timezone, setTimezone] = useState(browserZone());
  const start = useMutation({
    mutationFn: async () => {
      if (source === 'hevy') {
        return unwrap(api.POST('/fitness/v1/import/hevy', { body: { api_key: key.trim(), timezone } }));
      }
      const csv = await file!.text();
      if (!csv.trim()) throw new Error('That file is empty.');
      const body = { csv, timezone, ...(source === 'strong' ? { weight_unit: weightUnit } : {}) };
      return unwrap(
        source === 'hevy-csv'
          ? api.POST('/fitness/v1/import/hevy-csv', { body })
          : source === 'strong'
            ? api.POST('/fitness/v1/import/strong', { body })
            : api.POST('/fitness/v1/import/fitnotes', { body }),
      );
    },
  });
  const ready = source === 'hevy' ? key.trim().length > 0 : file !== null;
  return (
    <form
      className="import-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        // Here, so an import that's ready after they left the page doesn't pull them back.
        if (ready && !start.isPending) start.mutate(undefined, { onSuccess: (job) => onStarted(job.id) });
      }}
    >
      <fieldset className="import-form" disabled={start.isPending}>
        <Section header="Import" footer={SOURCES.find((s) => s.value === source)!.help}>
          <PickerRow
            title="From"
            value={source}
            options={SOURCES}
            onChange={(s) => {
              start.reset();
              setFile(null);
              setSource(s);
            }}
          />
          {source === 'hevy' ? (
            <FieldRow
              label="Hevy API Key"
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          ) : (
            <FieldRow
              // A new field for another app: its file isn't this one's.
              key={source}
              label="CSV File"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                start.reset();
                setFile(e.target.files?.[0] ?? null);
              }}
            />
          )}
          {source === 'strong' && (
            <PickerRow
              title="Weights in the File"
              value={weightUnit}
              options={WEIGHT_UNITS}
              onChange={setWeightUnit}
            />
          )}
          <FieldRow label="Time Zone" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        </Section>
      </fieldset>
      <ErrorText error={start.error} />
      <AppButton type="submit" kind="filled" wide disabled={!ready || start.isPending}>
        {start.isPending ? 'Reading…' : 'Preview Import'}
      </AppButton>
      <p className="note">
        Nothing is saved until you’ve seen the preview and import it. Importing the same history again updates
        it; nothing is doubled.
      </p>
    </form>
  );
}

const busy = (s: Job['status']) => s === 'fetching' || s === 'committing';
const STATUS: Record<Job['status'], string> = {
  fetching: 'Reading from Hevy…',
  ready: 'Ready to Review',
  committing: 'Importing…',
  committed: 'Imported',
  failed: 'Failed',
};

function JobView({ id, onDone }: { id: string; onDone: () => void }) {
  const invalidate = useInvalidateFitness();
  const [mappings, setMappings] = useState<Map<string, { exercise_id: string | null; title: string | null }>>(
    () => new Map(),
  );
  const [mapping, setMapping] = useState<Schemas['FitImportExercise'] | null>(null);
  const job = useQuery({
    queryKey: ['import-job', id],
    queryFn: () => unwrap(api.GET('/fitness/v1/import/{job}', { params: { path: { job: id } } })),
    refetchInterval: (q) => (q.state.data && busy(q.state.data.status) ? 1000 : false),
  });
  const commit = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST('/fitness/v1/import/{job}/commit', {
          params: { path: { job: id } },
          body: { mappings: [...mappings].map(([key, m]) => ({ key, exercise_id: m.exercise_id })) },
        }),
      ),
    onSuccess: () => job.refetch(),
  });

  const j = job.data;
  const committed = j?.status === 'committed';
  useEffect(() => {
    if (committed) void invalidate();
  }, [committed]);
  const reviewing = j?.status === 'ready' || j?.status === 'failed';
  useRefocus(j?.status);
  useUnsaved(mappings.size > 0 && reviewing && !commit.isPending);

  if (!j) {
    return job.isError ? (
      <>
        <ErrorText error={job.error} />
        <AppButton wide onClick={onDone}>
          Start Over
        </AppButton>
      </>
    ) : (
      <Loading label="Reading the import" />
    );
  }
  const match = (to: { exercise_id: string | null; title: string | null }) => {
    setMappings(new Map(mappings).set(mapping!.key, to));
    setMapping(null);
  };
  const counts = j.preview?.counts;
  return (
    <>
      <ErrorText error={job.error} />
      <Section header={`${label(j.source.replace('_', ' '))} Import`}>
        <ListRow
          testId="import-status"
          title={<span role="status">{STATUS[j.status]}</span>}
          detail={
            j.progress && busy(j.status)
              ? `${j.progress.done} of ${j.progress.total} ${j.progress.step}`
              : undefined
          }
          trailing={busy(j.status) ? <Loading label="Working" /> : undefined}
        />
        {counts && !committed && (
          <ListRow
            testId="import-counts"
            title={`${count(counts.workouts, 'workout')} · ${count(counts.sets, 'set')}`}
            detail={[
              count(counts.exercises, 'exercise'),
              count(counts.routines, 'routine'),
              count(counts.body_measurements, 'measurement'),
              count(counts.weights, 'weigh-in'),
            ].join(' · ')}
          />
        )}
      </Section>
      <ErrorText error={j.error?.message ?? commit.error} />

      {j.preview && reviewing && (
        <div className="import-actions">
          <AppButton kind="filled" disabled={commit.isPending} onClick={() => commit.mutate()}>
            {j.status === 'failed' ? 'Try Again' : 'Import'}
          </AppButton>
          <AppButton disabled={commit.isPending} onClick={onDone}>
            Cancel Import
          </AppButton>
        </div>
      )}
      {j.preview && !committed && (
        <>
          <Section
            header={`Exercises: ${j.preview.matched} Matched, ${j.preview.unmatched} New`}
            footer="A new one becomes your own exercise unless you match it to another. Your matches are remembered for next time."
          >
            {j.preview.exercises.map((x) => {
              const m = mappings.get(x.key);
              const target = (m ? m.title : x.exercise_title) ?? 'new exercise';
              const how = m ? ' (your match)' : x.matched_by ? ` (${x.matched_by})` : '';
              const text = { title: x.title, detail: `${count(x.uses, 'use')} → ${target}${how}` };
              return reviewing ? (
                <ListRow
                  key={x.key}
                  testId="import-exercise"
                  {...text}
                  value="Change"
                  onPress={() => setMapping(x)}
                />
              ) : (
                <ListRow key={x.key} {...text} />
              );
            })}
          </Section>
          <Warnings warnings={j.preview.warnings} />
        </>
      )}

      {committed && j.result && (
        <>
          <Section>
            <ListRow
              testId="import-result"
              title={`Imported ${count(j.result.written.workouts, 'workout')}, ${count(j.result.written.sets, 'set')}, ${count(j.result.written.exercises, 'exercise')} and ${count(j.result.written.routines, 'routine')}.`}
              detail={
                j.result.kept.body_measurements > 0 || j.result.kept.weights > 0
                  ? `Kept your own ${count(j.result.kept.body_measurements, 'measurement')} and ${count(j.result.kept.weights, 'weigh-in')}.`
                  : undefined
              }
            />
            <ListRow title="See Your Workouts" to="/fitness/workouts" />
            <ListRow title="Import Something Else" action onPress={onDone} />
          </Section>
          <Warnings warnings={j.result.warnings} />
        </>
      )}
      {j.status === 'failed' && !j.preview && (
        <AppButton wide onClick={onDone}>
          Start Over
        </AppButton>
      )}

      {mapping && (
        <Sheet title={`Match “${mapping.title}”`} onClose={() => setMapping(null)}>
          <Section>
            <ListRow
              title="Keep as a New Exercise"
              action
              onPress={() => match({ exercise_id: null, title: null })}
            />
          </Section>
          <ExercisePicker onPick={(e) => match({ exercise_id: e.id, title: e.title })} />
        </Sheet>
      )}
    </>
  );
}

function Warnings({ warnings }: { warnings: readonly string[] }) {
  if (warnings.length === 0) return null;
  return (
    <Section header={`Warnings (${warnings.length})`}>
      {warnings.map((w, i) => (
        <ListRow key={i} title={w} />
      ))}
    </Section>
  );
}

const EXPORTS = [
  { title: 'Everything (JSON)', format: 'json', dataset: 'workouts' },
  { title: 'Workouts (CSV)', format: 'csv', dataset: 'workouts' },
  { title: 'Measurements and Weight (CSV)', format: 'csv', dataset: 'body' },
] as const;

/** Downloads through the API client (the session is a bearer token, so a plain link can't carry it). */
function Export() {
  const download = useMutation({
    mutationFn: async ({ format, dataset }: (typeof EXPORTS)[number]) => {
      const { data, response } = await api.GET('/fitness/v1/export', {
        params: { query: { format, dataset } },
        parseAs: 'blob',
      });
      if (!response.ok || !data) throw new Error(`Export failed (${response.status})`);
      const name =
        /filename="?([^";]+)"?/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
        `fitness-${format === 'json' ? 'export.json' : `${dataset}.csv`}`;
      const url = URL.createObjectURL(data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  });
  return (
    <>
      <Section
        header="Export"
        footer="Everything is yours. The workouts CSV has Hevy’s columns, and imports back here without doubling anything."
      >
        {EXPORTS.map((x) => (
          <ListRow
            key={x.title}
            title={x.title}
            value={download.isPending && download.variables === x ? 'Downloading…' : undefined}
            action
            onPress={() => {
              if (!download.isPending) download.mutate(x);
            }}
          />
        ))}
      </Section>
      <ErrorText error={download.error} />
    </>
  );
}
