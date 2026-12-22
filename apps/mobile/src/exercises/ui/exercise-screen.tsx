import {
  AppText,
  HeaderActions,
  Icon,
  LineChart,
  ListRow,
  Loading,
  Page,
  Section,
  confirm,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import { Stack, useRouter } from 'expo-router';
import { type ReactNode, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { dayLabel, shortDate } from '../../history/feed';
import { ExerciseMediaView } from '../../media/ui/exercise-media';
import { chart, exerciseHistory, records, strength } from '../../stats/compute';
import type { StatsData } from '../../stats/data';
import { useOpenWorkout } from '../../stats/ui/open-workout';
import { useStatsData } from '../../stats/use-stats';
import { CHART_OF, recordCards, setRecordRows, strengthView } from '../../stats/view';
import { RECORD_LABEL } from '../../workout/derive';
import { SET_TYPE_LABEL, setSummary } from '../../workout/fields';
import { isCustom } from '../../workout/library';
import { type LiveSnapshot, type LiveWorkout, localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { setArchived } from '../archive';
import { exerciseDetail, sessionsText } from '../labels';

const HISTORY_PAGE = 20;

/**
 * One exercise: its pictures, its records (each with a chart of every session
 * and a link to the workout that set it), the heaviest weight for each rep
 * count, the strength level for the squat, bench and deadlift, and every
 * session. One of your own can be edited and archived here.
 */
export function ExerciseScreen({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  const data = useStatsData(snap);
  return (
    <>
      <Stack.Screen options={{ title: 'Exercise' }} />
      {live && snap?.loaded && data ? (
        <Exercise key={id} id={id} live={live} snap={snap} data={data} />
      ) : (
        <Loading />
      )}
    </>
  );
}

function Exercise({
  id,
  live,
  snap,
  data,
}: {
  id: string;
  live: LiveWorkout;
  snap: LiveSnapshot;
  data: StatsData;
}) {
  const router = useRouter();
  const openWorkout = useOpenWorkout();
  const [shown, setShown] = useState(HISTORY_PAGE);
  const [busy, setBusy] = useState(false);
  const today = localDateOf(Date.now());
  const { unit, distance } = snap.prefs;

  const derived = useMemo(() => {
    const type = data.ctx.info(id).type;
    const recs = records(data, id);
    const cards = recordCards(recs, type, unit, distance).map((c) => ({
      ...c,
      points: chart(data, id, CHART_OF[c.kind]).map((p) => ({ key: p.workout_id, value: p.value })),
    }));
    return {
      type,
      sessions: recs.sessions,
      cards,
      setRecords: setRecordRows(recs, unit),
      strength: strengthView(strength(data, id), unit),
      history: exerciseHistory(data, id),
    };
  }, [data, id, unit, distance]);

  const ex = data.exercises.get(id);
  const logged = data.workouts.flatMap((w) => w.exercises).find((e) => e.exercise_id === id);
  if (!ex && !logged) {
    return (
      <>
        <HeaderActions actions={[]} />
        <Page>
          <Section>
            <ListRow
              title={
                snap.catalogVersion === null
                  ? 'This exercise isn’t on this phone yet. The exercise catalog downloads the first time the phone is online.'
                  : 'This exercise isn’t on this phone. It was deleted, or hasn’t synced yet.'
              }
            />
          </Section>
        </Page>
      </>
    );
  }
  const title = ex?.title || logged?.title || 'Exercise';
  const custom = ex !== undefined && isCustom(ex);
  const archived = ex?.own?.archived ?? false;

  const edit = () => router.push({ pathname: '/exercises/[id]/edit', params: { id } });
  const archive = async () => {
    const ok = await confirm({
      title: `Archive ${title}?`,
      message:
        'It won’t be listed to add to workouts and routines any more. Its history stays, and you can restore it.',
      action: 'Archive',
    });
    if (ok) await setArchived(live, id, true);
  };

  return (
    <>
      <HeaderActions
        actions={
          !custom
            ? []
            : archived
              ? [{ label: 'Edit', onPress: edit }]
              : [
                  {
                    icon: 'more',
                    label: 'More',
                    menu: [
                      { key: 'edit', title: 'Edit', icon: 'edit', onPress: edit },
                      { key: 'archive', title: 'Archive', icon: 'archive', onPress: () => void archive() },
                    ],
                  },
                ]
        }
      />
      <Page>
        <Section footer={archived ? 'Archived: it isn’t listed to add to workouts and routines.' : undefined}>
          <View style={styles.block}>
            <AppText variant="title2" accessibilityRole="header">
              {title}
            </AppText>
            <AppText variant="subheadline" color="secondaryLabel">
              {[ex ? exerciseDetail(ex) : null, sessionsText(derived.sessions)].filter(Boolean).join(' · ')}
            </AppText>
            {ex?.catalog?.media?.length ? (
              <View style={styles.media}>
                <ExerciseMediaView media={ex.catalog.media} title={title} />
              </View>
            ) : null}
          </View>
          {archived ? (
            <ListRow
              title="Restore Exercise"
              tone="tint"
              disabled={busy}
              onPress={() => {
                setBusy(true);
                void setArchived(live, id, false).finally(() => setBusy(false));
              }}
            />
          ) : null}
        </Section>

        <Section title="Personal Records">
          {derived.cards.length === 0 ? (
            <ListRow title="No records yet. Finish a set of this exercise and its bests show here." />
          ) : null}
          {derived.cards.map((c) => (
            <LinkedRow
              key={c.kind}
              label={`${c.label}: ${c.value}${c.detail ? ` (${c.detail})` : ''}, ${dayLabel(c.date, today)}`}
              date={shortDate(c.date, today)}
              onPress={() => openWorkout(c.workoutId)}
              below={c.points.length > 1 ? <LineChart points={c.points} /> : null}
            >
              <AppText variant="subheadline" color="secondaryLabel">
                {c.label}
              </AppText>
              <AppText variant="title2" style={styles.figures}>
                {c.value}
                {c.detail ? (
                  <AppText variant="subheadline" color="secondaryLabel">
                    {` ${c.detail}`}
                  </AppText>
                ) : null}
              </AppText>
            </LinkedRow>
          ))}
        </Section>

        {derived.setRecords.length > 0 ? (
          <Section title="Set Records">
            {derived.setRecords.map((r) => {
              const reps = `${r.reps} ${r.reps === 1 ? 'rep' : 'reps'}`;
              return (
                <LinkedRow
                  key={r.reps}
                  label={`${reps}: ${r.weight}, ${dayLabel(r.date, today)}`}
                  date={shortDate(r.date, today)}
                  onPress={() => openWorkout(r.workoutId)}
                >
                  <View style={styles.setRecord}>
                    <AppText style={styles.reps}>{reps}</AppText>
                    <AppText style={styles.figures}>{r.weight}</AppText>
                  </View>
                </LinkedRow>
              );
            })}
          </Section>
        ) : null}

        {derived.strength ? (
          <Section
            title="Strength Level"
            footer={
              derived.strength.state === 'ready'
                ? 'Against a standard of body-weight multiples, not other users.'
                : undefined
            }
          >
            {derived.strength.state === 'unavailable' ? (
              <ListRow title={derived.strength.reason} />
            ) : (
              [
                <View key="level" accessible style={styles.block}>
                  <AppText variant="title2">{derived.strength.level}</AppText>
                  <AppText variant="subheadline" color="secondaryLabel">
                    {`Best 1RM ${derived.strength.best} · ${derived.strength.ratio}`}
                  </AppText>
                  {derived.strength.next ? (
                    <AppText variant="subheadline" color="secondaryLabel">
                      {`Next: ${derived.strength.next}`}
                    </AppText>
                  ) : null}
                </View>,
                ...derived.strength.thresholds.map((t) => (
                  <ListRow
                    key={t.level}
                    title={t.level}
                    value={t.weight}
                    subtitle={t.reached ? 'Reached' : undefined}
                  />
                )),
              ]
            )}
          </Section>
        ) : null}

        <Section title="History">
          {derived.history.length === 0 ? <ListRow title="Not done yet." /> : null}
          {derived.history.slice(0, shown).map((s) => {
            const lines = s.sets.map((x, i) => {
              const what = setSummary(x, derived.type, unit, distance) ?? '–';
              const tag =
                SET_TYPE_LABEL[x.type] ||
                String(s.sets.slice(0, i + 1).filter((y) => y.type !== 'warmup').length);
              return { id: x.id, warmup: x.type === 'warmup', text: `${tag} ${what}` };
            });
            const prs = s.prs.map((k) => RECORD_LABEL[k]);
            return (
              <LinkedRow
                key={s.workout_id}
                label={[s.title, dayLabel(s.local_date, today), ...lines.map((l) => l.text), ...prs].join(
                  ', ',
                )}
                date={dayLabel(s.local_date, today)}
                onPress={() => openWorkout(s.workout_id)}
                below={
                  <>
                    {lines.map((l) => (
                      <AppText
                        key={l.id}
                        variant="subheadline"
                        color={l.warmup ? 'secondaryLabel' : 'label'}
                        style={styles.figures}
                      >
                        {l.text}
                      </AppText>
                    ))}
                    {prs.length > 0 ? (
                      <AppText variant="footnote" color="secondaryLabel">
                        {prs.join(' · ')}
                      </AppText>
                    ) : null}
                  </>
                }
              >
                <AppText variant="headline">{s.title}</AppText>
              </LinkedRow>
            );
          })}
          {derived.history.length > shown ? (
            <ListRow title="Show More" tone="tint" onPress={() => setShown((n) => n + HISTORY_PAGE)} />
          ) : null}
        </Section>
      </Page>
    </>
  );
}

/** A row that opens a workout: its content, the date beside it (under it at large text sizes), and more below. */
function LinkedRow({
  label,
  date,
  onPress,
  below,
  children,
}: {
  label: string;
  date: string;
  onPress: () => void;
  below?: ReactNode;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const stacked = useLargeText();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens the workout"
      onPress={onPress}
      style={({ pressed }) => [styles.linked, pressed ? { backgroundColor: colors.fill } : null]}
    >
      <View style={styles.head}>
        <View style={stacked ? styles.fill : styles.beside}>
          <View style={stacked ? null : styles.fill}>{children}</View>
          <AppText variant="subheadline" color="secondaryLabel">
            {date}
          </AppText>
        </View>
        <Icon name="chevron" size={14} color={colors.tertiaryLabel} />
      </View>
      {below}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: 16, paddingVertical: 14, gap: 2 },
  media: { marginTop: 10 },
  figures: { fontVariant: ['tabular-nums'] },
  linked: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  beside: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  fill: { flex: 1 },
  setRecord: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  reps: { minWidth: 72 },
});
