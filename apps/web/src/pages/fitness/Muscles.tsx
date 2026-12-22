import { daysBetween, DRAWN, MUSCLE_GROUPS, type MuscleGroup } from '@macrotracker/shared/fitness';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Schemas, unwrap } from '../../api/client';
import { today } from '../../format';
import { Columns, ErrorText, ListRow, Loading, Page, PickerRow, Section, Segmented } from '../../ui';
import { HBar } from '../../ui/charts';
import { BodyMap, type Shade } from './BodyMap';
import { fmtVolume, label, useUnits } from './common';
import { useOverview } from './LastDays';
import { amount, type RangeKey, useStatRange, useTwelveWeeks } from './Progress';
import './progress.css';

const MODES = [
  { value: 'volume', label: 'Volume' },
  { value: 'frequency', label: 'Frequency' },
  { value: 'recovery', label: 'Recovery' },
] as const;
type Mode = (typeof MODES)[number]['value'];

const RANGES: readonly { value: RangeKey; label: string }[] = [
  { value: '7d', label: 'Last 7 Days' },
  { value: 'week', label: 'This Week' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '3m', label: 'Last 3 Months' },
  { value: '1y', label: 'Last Year' },
  { value: 'all', label: 'All Time' },
];
/** Where nothing was found: "No sets in the last 7 days." */
const PHRASE: Record<RangeKey, string> = {
  '7d': 'in the last 7 days',
  week: 'this week',
  '30d': 'in the last 30 days',
  '3m': 'in the last 3 months',
  '1y': 'in the last year',
  all: 'yet',
};
const SETS_NOTE = 'A set counts 1 for its main muscle and ½ for each secondary one. Warm-ups don’t count.';

type Distribution = Schemas['FitStatsDistribution']['current'];
type Recovery = Schemas['FitMuscleRecovery'];

const inOrder = (a: { muscle: MuscleGroup }, b: { muscle: MuscleGroup }) =>
  MUSCLE_GROUPS.indexOf(a.muscle) - MUSCLE_GROUPS.indexOf(b.muscle);

// ── What the figures show, shaded as on the phone (apps/mobile/src/stats/view.ts) ──

function volumeShades(d: Distribution): Shade[] {
  const most = Math.max(0, ...d.muscles.map((m) => m.sets));
  return d.muscles
    .filter((m) => m.sets > 0)
    .map((m) => ({
      muscle: m.muscle,
      intensity: m.sets / most,
      tone: 'load',
      text: amount(m.sets, 'set'),
    }));
}

/** Past a week, days trained are an average a week, so the shades of every range compare. */
const overAWeek = (d: Distribution) => daysBetween(d.from, d.to) >= 7;

function frequencyShades(d: Distribution): Shade[] {
  const average = overAWeek(d);
  const weeks = average ? (daysBetween(d.from, d.to) + 1) / 7 : 1;
  return d.muscles
    .filter((m) => m.days > 0)
    .sort((a, b) => b.days - a.days || inOrder(a, b))
    .map((m) => {
      const n = m.days / weeks;
      const text = n < 0.05 ? 'Under 0.1 days' : amount(n, 'day');
      return {
        muscle: m.muscle,
        intensity: Math.min(1, n / 4),
        tone: 'load',
        text: average ? `${text} a week` : text,
      };
    });
}

const toneOf = (score: number) => (score < 50 ? 'fatigued' : score < 85 ? 'recovering' : 'fresh');
const recoveryText = (score: number) => `${label(toneOf(score))}, ${score}%`;

const recoveryShades = (muscles: readonly Recovery[]): Shade[] =>
  muscles
    .filter((m) => m.recent_sets > 0)
    .sort((a, b) => a.score - b.score || inOrder(a, b))
    .map((m) => ({
      muscle: m.muscle,
      intensity: 1 - m.score / 100,
      tone: toneOf(m.score),
      text: recoveryText(m.score),
    }));

/** Groups that aren't one muscle: listed only when there's something to say. */
const NOT_A_MUSCLE: ReadonlySet<MuscleGroup> = new Set(['cardio', 'full_body', 'other']);

/** Every muscle: the shaded ones as they come, then the rest with `none`. */
function muscleRows(shades: readonly Shade[], none: string): { muscle: MuscleGroup; text: string }[] {
  const shaded = new Set(shades.map((s) => s.muscle));
  return [
    ...shades,
    ...MUSCLE_GROUPS.filter((m) => !shaded.has(m) && !NOT_A_MUSCLE.has(m)).map((muscle) => ({
      muscle,
      text: none,
    })),
  ];
}

// ── The page ──

function useRecovery() {
  // Hour-sensitive: the current instant, to the minute so the key stays put.
  const [now] = useState(() => {
    const d = new Date();
    d.setSeconds(0, 0);
    return d.toISOString();
  });
  return useQuery({
    queryKey: ['fitness', 'recovery', now],
    queryFn: () => unwrap(api.GET('/fitness/v1/stats/muscles/recovery', { params: { query: { now } } })),
  });
}

/** What each muscle got over a range, or how recovered it is now: on the body, then as a list. */
export function MusclesPage() {
  const units = useUnits();
  const [mode, setMode] = useState<Mode>('volume');
  const [key, setKey] = useState<RangeKey>('7d');
  const { range, error: rangeError } = useStatRange(key);
  const distribution = useQuery({
    queryKey: ['fitness', 'distribution', range?.from, range?.to, 'none'],
    queryFn: () =>
      unwrap(
        api.GET('/fitness/v1/stats/muscles/distribution', {
          params: { query: { ...range!, compare: 'none' } },
        }),
      ),
    enabled: !!range,
    placeholderData: keepPreviousData,
  });
  const recovery = useRecovery();

  const current = range || !rangeError ? distribution.data?.current : undefined;
  const isRecovery = mode === 'recovery';
  const shades = isRecovery
    ? recovery.data && recoveryShades(recovery.data.muscles)
    : current && (mode === 'volume' ? volumeShades(current) : frequencyShades(current));
  const error = isRecovery ? recovery.error : (rangeError ?? distribution.error);
  const stale = !isRecovery && distribution.isPlaceholderData ? 'progress-stale' : undefined;

  const average = !!current && overAWeek(current);
  const { empty, none, footer } = {
    volume: { empty: `No sets ${PHRASE[key]}.`, none: '0 sets', footer: SETS_NOTE },
    frequency: {
      empty: `No workouts ${PHRASE[key]}.`,
      none: average ? '0 days a week' : '0 days',
      footer: average
        ? 'The average number of days a week each muscle was trained. Warm-ups don’t count.'
        : 'Days each muscle was trained. Warm-ups don’t count.',
    },
    recovery: {
      empty: 'Every muscle is fresh.',
      none: 'Fresh, 100%',
      footer: 'An estimate from the last 7 days’ sets.',
    },
  }[mode];
  const volumes = new Map(mode === 'volume' ? current?.muscles.map((m) => [m.muscle, m.volume_kg]) : []);
  const detail = (muscle: MuscleGroup) => {
    const volume = volumes.get(muscle) ?? 0;
    return [
      ...(volume > 0 ? [fmtVolume(volume, units.unit_weight)] : []),
      ...(DRAWN.front.has(muscle) || DRAWN.back.has(muscle) ? [] : ['Not on the figure']),
    ].join(' · ');
  };

  return (
    <Page title="Muscles" back={{ to: '/fitness/progress', label: 'Progress' }}>
      <Segmented label="Show" value={mode} options={MODES} onChange={setMode} />
      <ErrorText error={error} />
      <Columns>
        <div>
          <Section>
            {!isRecovery && <PickerRow title="Range" value={key} options={RANGES} onChange={setKey} />}
            {!shades && !error && <Loading />}
            {shades && (
              <div className={stale}>
                <div className="body-figures">
                  <BodyMap side="front" shades={shades} />
                  <BodyMap side="back" shades={shades} />
                </div>
                {shades.length === 0 && <p className="body-empty">{empty}</p>}
              </div>
            )}
          </Section>
        </div>
        {shades && shades.length > 0 && (
          <div className={`progress-rows ${stale ?? ''}`}>
            <Section header="All Muscles" footer={footer}>
              {muscleRows(shades, none).map((r) => (
                <ListRow key={r.muscle} title={label(r.muscle)} detail={detail(r.muscle)} value={r.text} />
              ))}
            </Section>
          </div>
        )}
      </Columns>
      <Columns>
        <div>
          <WeeklySets />
        </div>
        <div>
          {!isRecovery && <ErrorText error={recovery.error} />}
          {(recovery.data || !recovery.error) && <RecoveryList muscles={recovery.data?.muscles} />}
        </div>
      </Columns>
    </Page>
  );
}

function WeeklySets() {
  const to = today();
  const overview = useOverview();
  const from = useTwelveWeeks();
  const sets = useQuery({
    queryKey: ['fitness', 'muscle-sets', from, to],
    queryFn: () =>
      unwrap(api.GET('/fitness/v1/stats/muscles/sets', { params: { query: { bucket: 'week', from, to } } })),
    enabled: !!from,
  });
  const error = sets.error ?? overview.error;
  const series = sets.data?.series
    .map((s) => ({ ...s, total: s.points.reduce((a, p) => a + p.value, 0) }))
    .filter((s) => s.total > 0)
    .sort((a, b) => b.total - a.total || inOrder(a, b));
  return (
    <>
      <ErrorText error={error} />
      {(series || !error) && (
        <Section header="Sets per Muscle by Week" footer={`The last 12 weeks. ${SETS_NOTE}`}>
          {!series && <Loading />}
          {series?.length === 0 && <ListRow title="No sets in the last 12 weeks." />}
          {series?.map((s) => {
            const most = Math.max(...s.points.map((p) => p.value));
            return (
              <div className="progress-weeks" key={s.muscle}>
                <span className="name">{label(s.muscle)}</span>
                <span className="mini" aria-hidden="true">
                  {s.points.map((p) => (
                    <span
                      key={p.start}
                      style={{ height: `${(p.value / most) * 100}%` }}
                      title={`${p.start}: ${amount(p.value, 'set')}`}
                    />
                  ))}
                </span>
                <span className="average">{amount(s.total / s.points.length, 'set')} a week</span>
                <span className="visually-hidden">
                  Week by week: {s.points.map((p) => Math.round(p.value * 10) / 10).join(', ')}
                </span>
              </div>
            );
          })}
        </Section>
      )}
    </>
  );
}

const agoText = (hours: number) =>
  hours < 1
    ? 'under an hour ago'
    : hours < 48
      ? `${amount(Math.round(hours), 'hour')} ago`
      : `${amount(Math.round(hours / 24), 'day')} ago`;

const TONE_COLOR = { fatigued: 'var(--danger)', recovering: 'var(--fat)', fresh: 'var(--carb)' };

/** The muscles trained in the last 60 days (as far as the server looks), the least recovered first. */
function RecoveryList({ muscles }: { muscles: readonly Recovery[] | undefined }) {
  const trained = muscles
    ?.filter((m) => m.last_trained_at)
    .sort((a, b) => a.score - b.score || inOrder(a, b));
  return (
    <Section
      header="Recovery"
      footer="A planning hint from recent sets and the time since: 0% was just trained hard, 100% is fresh."
    >
      {!trained && <Loading />}
      {trained?.length === 0 && <ListRow title="Every muscle is fresh." />}
      {trained && trained.length > 0 && (
        <div className="progress-bars">
          {trained.map((m) => (
            <HBar
              key={m.muscle}
              label={label(m.muscle)}
              fraction={m.score / 100}
              color={TONE_COLOR[toneOf(m.score)]}
              text={`${recoveryText(m.score)}${m.hours_since === null ? '' : ` · ${agoText(m.hours_since)}`}`}
            />
          ))}
        </div>
      )}
    </Section>
  );
}
