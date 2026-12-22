import { HBar, ListRow, Loading, Page, Section, Segmented } from '@macrotracker/native-ui';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { weightLabel } from '../../workout/fields';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { distribution, firstWorkoutDate, muscleSets, topExercises } from '../compute';
import { useStatsData } from '../use-stats';
import {
  RANGES,
  RANGE_LABEL,
  type RangeKey,
  bucketOf,
  distributionRows,
  rangeOf,
  setCountRows,
} from '../view';
import { Block, ShareBars } from './parts';

const RANGE_CHOICES = RANGES.map((value) => ({ value, label: RANGE_LABEL[value] }));
/** How many muscles show before Show All. */
const TOP = 6;

/**
 * The statistics for a range: effective sets per muscle, each muscle's share
 * of them against the period before, and the main exercises.
 */
export function StatisticsScreen() {
  const { snap } = useLiveWorkout();
  const data = useStatsData(snap, useIsFocused());
  const router = useRouter();
  const [key, setKey] = useState<RangeKey>('30d');
  const [all, setAll] = useState(false);
  const today = localDateOf(Date.now());
  const unit = snap?.prefs.unit ?? 'kg';

  const derived = useMemo(() => {
    if (!data) return null;
    const range = rangeOf(key, today, firstWorkoutDate(data));
    const dist = distribution(data, range);
    return {
      sets: setCountRows(muscleSets(data, bucketOf(key), range)),
      shares: distributionRows(dist.current, dist.previous),
      compare: dist.previous.muscles.length > 0,
      main: topExercises(data, range, 10),
    };
  }, [data, key, today]);

  const title = <Stack.Screen options={{ title: 'Statistics' }} />;
  if (!derived) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }
  const { sets, shares, compare, main } = derived;
  // Most first.
  const most = sets[0]?.value ?? 0;
  return (
    <>
      {title}
      <Page>
        <Segmented name="Range" options={RANGE_CHOICES} value={key} onChange={setKey} />
        <Section
          title="Sets per Muscle"
          footer="A set counts 1 for its main muscle and ½ for each secondary one. Warm-ups don’t count."
        >
          {sets.length === 0 ? (
            <ListRow title="No working sets in this range." />
          ) : (
            <Block>
              {(all ? sets : sets.slice(0, TOP)).map((s) => (
                <HBar key={s.muscle} label={s.label} fraction={s.value / most} text={s.text} />
              ))}
            </Block>
          )}
          {sets.length > TOP ? (
            <ListRow title={all ? 'Show Less' : 'Show All'} tone="tint" onPress={() => setAll(!all)} />
          ) : null}
        </Section>
        <Section
          title="Share of Sets"
          footer={compare ? 'The thin bar is the same number of days before.' : undefined}
        >
          {shares.length === 0 ? (
            <ListRow title="No working sets in this range." />
          ) : (
            <ShareBars rows={shares} compare={compare} />
          )}
        </Section>
        <Section title="Main Exercises">
          {main.length === 0 ? <ListRow title="No exercises in this range." /> : null}
          {main.map((m) => (
            <ListRow
              key={m.exercise_id}
              title={m.title}
              subtitle={[
                m.sessions === 1 ? '1 session' : `${m.sessions} sessions`,
                m.sets === 1 ? '1 set' : `${m.sets} sets`,
                m.best_e1rm_kg === null ? null : `best 1RM ${weightLabel(m.best_e1rm_kg, unit)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
              onPress={() => router.push({ pathname: '/exercises/[id]', params: { id: m.exercise_id } })}
            />
          ))}
        </Section>
      </Page>
    </>
  );
}
