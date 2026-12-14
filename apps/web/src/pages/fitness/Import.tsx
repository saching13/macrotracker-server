import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useEffect, useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { OrbLoader, Section, Sheet, SmallOrb } from '../../components/ui';
import { browserZone, FitnessNav, label, useInvalidateFitness } from './common';
import { ExercisePicker } from './ExercisePicker';

type Job = Schemas['FitImportJob'];
type Source = 'hevy' | 'hevy-csv' | 'strong' | 'fitnotes';

const SOURCES: { key: Source; label: string; help: string }[] = [
  {
    key: 'hevy',
    label: 'Hevy (API key)',
    help: 'Hevy Pro: Settings → Developer → API key. Used once, never stored.',
  },
  {
    key: 'hevy-csv',
    label: 'Hevy CSV',
    help: 'Hevy: Settings → Export & Import Data → Export workouts. Also re-imports our own CSV export.',
  },
  { key: 'strong', label: 'Strong CSV', help: 'Strong: Settings → Export Strong Data.' },
  { key: 'fitnotes', label: 'FitNotes CSV', help: 'FitNotes: Settings → Spreadsheet Export.' },
];

/** Moving in from Hevy, Strong or FitNotes: stage → review the exercise matches → commit. And export. */
export function ImportPage() {
  const [jobId, setJobId] = useState<string | null>(null);
  return (
    <>
      <h1>Import & export</h1>
      <FitnessNav />
      {jobId ? <JobView id={jobId} onDone={() => setJobId(null)} /> : <StartImport onStarted={setJobId} />}
      <Export />
    </>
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
      const body = { csv, timezone, ...(source === 'strong' ? { weight_unit: weightUnit } : {}) };
      return unwrap(
        source === 'hevy-csv'
          ? api.POST('/fitness/v1/import/hevy-csv', { body })
          : source === 'strong'
            ? api.POST('/fitness/v1/import/strong', { body })
            : api.POST('/fitness/v1/import/fitnotes', { body }),
      );
    },
    onSuccess: (job) => {
      setKey('');
      onStarted(job.id);
    },
  });
  const ready = source === 'hevy' ? key.trim().length > 0 : file !== null;
  return (
    <Section
      header="Import"
      footer="Nothing is written until you review the preview and commit. Importing the same history again updates it; nothing duplicates."
    >
      <form
        className="form-card"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (ready) start.mutate();
        }}
      >
        <label className="field">
          <span>From</span>
          <select className="input" value={source} onChange={(e) => setSource(e.target.value as Source)}>
            {SOURCES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <p className="secondary small">{SOURCES.find((s) => s.key === source)!.help}</p>
        {source === 'hevy' ? (
          <label className="field">
            <span>Hevy API key</span>
            <input
              className="input"
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
        ) : (
          <label className="field">
            <span>CSV file</span>
            <input
              className="input file"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        )}
        {source === 'strong' && (
          <label className="field">
            <span>Weights in the file are in</span>
            <select
              className="input"
              value={weightUnit}
              onChange={(e) => setWeightUnit(e.target.value as 'kg' | 'lb')}
            >
              <option value="kg">kg</option>
              <option value="lb">lb</option>
            </select>
          </label>
        )}
        <label className="field">
          <span>Logged in time zone</span>
          <input className="input" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
        </label>
        {start.isError && <p className="error">{start.error.message}</p>}
        <p>
          <button className="button wide" type="submit" disabled={!ready || start.isPending}>
            {start.isPending ? 'Reading…' : 'Preview import'}
          </button>
        </p>
      </form>
    </Section>
  );
}

const busy = (s: Job['status']) => s === 'fetching' || s === 'committing';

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
          body: {
            mappings: [...mappings].map(([key, m]) => ({ key, exercise_id: m.exercise_id })),
          },
        }),
      ),
    onSuccess: async () => {
      await job.refetch();
    },
  });

  const committed = job.data?.status === 'committed';
  useEffect(() => {
    if (committed) void invalidate();
  }, [committed]);

  if (job.isPending) return <OrbLoader message="Reading the import…" />;
  if (job.isError) return <p className="error">{job.error.message}</p>;
  const j = job.data;

  return (
    <>
      <Section header={`${label(j.source.replace('_', ' '))} import`}>
        <div className="row" data-testid="import-status">
          <span className="grow">
            {j.status === 'fetching'
              ? 'Reading from Hevy…'
              : j.status === 'ready'
                ? 'Ready to review'
                : j.status === 'committing'
                  ? 'Writing…'
                  : j.status === 'committed'
                    ? 'Imported'
                    : 'Failed'}
          </span>
          {busy(j.status) && <SmallOrb label="Working" />}
          {j.progress && busy(j.status) && (
            <span className="secondary small numeric">
              {j.progress.done}/{j.progress.total} {j.progress.step}
            </span>
          )}
        </div>
        {j.error && <div className="row error">{j.error.message}</div>}
      </Section>

      {j.preview && j.status !== 'committed' && (
        <>
          <Section header="What it holds">
            <div className="row">
              <span className="grow" data-testid="import-counts">
                {j.preview.counts.workouts} workouts · {j.preview.counts.sets} sets ·{' '}
                {j.preview.counts.exercises} exercises · {j.preview.counts.routines} routines ·{' '}
                {j.preview.counts.body_measurements} measurements · {j.preview.counts.weights} weigh-ins
              </span>
            </div>
          </Section>
          <Section
            header={`Exercises: ${j.preview.matched} matched, ${j.preview.unmatched} new`}
            footer="Unmatched exercises become custom exercises unless you map them. A mapping is remembered as an alias next time."
          >
            {j.preview.exercises.map((x) => {
              const m = mappings.get(x.key);
              const target = m ? m.title : x.exercise_title;
              return (
                <button
                  key={x.key}
                  className="row"
                  type="button"
                  onClick={() => setMapping(x)}
                  data-testid="import-exercise"
                >
                  <span className="grow">
                    <div className="name">{x.title}</div>
                    <div className="secondary small">
                      {x.uses} uses → {target ?? 'new custom exercise'}
                      {m ? ' (your mapping)' : x.matched_by ? ` (${x.matched_by})` : ''}
                    </div>
                  </span>
                  <span className="secondary small">Change</span>
                </button>
              );
            })}
          </Section>
          {j.preview.warnings.length > 0 && (
            <Section header={`Warnings (${j.preview.warnings.length})`}>
              {j.preview.warnings.map((w, i) => (
                <div className="row secondary small" key={i}>
                  {w}
                </div>
              ))}
            </Section>
          )}
          {(j.status === 'ready' || j.status === 'failed') && (
            <p className="actions">
              <button
                className="button"
                type="button"
                disabled={commit.isPending}
                onClick={() => commit.mutate()}
              >
                {j.status === 'failed' ? 'Commit again' : 'Commit import'}
              </button>
              <button className="button tonal" type="button" onClick={onDone}>
                Cancel
              </button>
            </p>
          )}
          {commit.isError && <p className="error">{commit.error.message}</p>}
        </>
      )}

      {j.status === 'committed' && j.result && (
        <Section header="Done">
          <div className="row" data-testid="import-result">
            <span className="grow">
              Wrote {j.result.written.workouts} workouts, {j.result.written.sets} sets,{' '}
              {j.result.written.exercises} exercises, {j.result.written.routines} routines.
              {(j.result.kept.body_measurements > 0 || j.result.kept.weights > 0) &&
                ` Kept your own ${j.result.kept.body_measurements} measurements and ${j.result.kept.weights} weigh-ins.`}
            </span>
          </div>
          {j.result.warnings.map((w, i) => (
            <div className="row secondary small" key={i}>
              {w}
            </div>
          ))}
          <Link className="row" to="/fitness/workouts">
            <span className="grow">See your workouts</span>
            <span aria-hidden="true">›</span>
          </Link>
          <button className="row" type="button" onClick={onDone}>
            <span className="grow">Import something else</span>
          </button>
        </Section>
      )}
      {j.status === 'failed' && !j.preview && (
        <p>
          <button className="button tonal wide" type="button" onClick={onDone}>
            Start over
          </button>
        </p>
      )}

      {mapping && (
        <Sheet title={`Map “${mapping.title}”`} onClose={() => setMapping(null)}>
          <p>
            <button
              className="button tonal wide"
              type="button"
              onClick={() => {
                setMappings(new Map(mappings).set(mapping.key, { exercise_id: null, title: null }));
                setMapping(null);
              }}
            >
              Keep as a new custom exercise
            </button>
          </p>
          <ExercisePicker
            onPick={(e) => {
              setMappings(new Map(mappings).set(mapping.key, { exercise_id: e.id, title: e.title }));
              setMapping(null);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

/** Downloads through the API client (the session is a bearer token, so a plain link can't carry it). */
function Export() {
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const download = async (key: string, format: 'json' | 'csv', dataset: 'workouts' | 'body') => {
    setError(null);
    setBusyKey(key);
    try {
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
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setBusyKey(null);
    }
  };
  const item = (key: string, name: string, format: 'json' | 'csv', dataset: 'workouts' | 'body') => (
    <button
      className="row"
      type="button"
      disabled={busyKey !== null}
      onClick={() => void download(key, format, dataset)}
    >
      <span className="grow">{name}</span>
      {busyKey === key ? <SmallOrb label="Exporting" /> : <span className="secondary small">Download</span>}
    </button>
  );
  return (
    <>
      <Section
        header="Export"
        footer="Everything is yours. The workouts CSV uses Hevy's columns and imports back here without duplicates."
      >
        {item('json', 'Everything (JSON)', 'json', 'workouts')}
        {item('csv-workouts', 'Workouts (CSV)', 'csv', 'workouts')}
        {item('csv-body', 'Body measurements and weight (CSV)', 'csv', 'body')}
      </Section>
      {error && <p className="error">{error}</p>}
    </>
  );
}
