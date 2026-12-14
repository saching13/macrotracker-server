import { layout, space, typography } from '@macrotracker/design-tokens';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme';
import { Body, Button, Card, Orb, Screen, SectionHeader } from '../../ui';
import { clock } from '../fields';
import { useLiveWorkout } from '../provider';
import { useNow } from './use-now';

/**
 * Today: resume the session in progress, start a routine, or Quick start.
 * Everything here reads the local database; starting never waits on the
 * network. (The schedule, rotation and progression targets arrive with
 * server phase F5; until then targets are the routine's own.)
 */
export function TodayScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { colors } = useTheme();
  const now = useNow(!!snap?.session);
  if (!live || !snap?.loaded) {
    return (
      <Screen title="Today">
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Orb />
        </View>
      </Screen>
    );
  }
  const go = () => router.navigate('/workout');
  const s = snap.session;
  const counts = new Map<string, number>();
  for (const re of snap.routineExercises) counts.set(re.routine_id, (counts.get(re.routine_id) ?? 0) + 1);

  return (
    <Screen title="Today">
      {s ? (
        <Card>
          <View style={{ padding: space.l, gap: space.m }}>
            <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>IN PROGRESS</Text>
            <Text style={[typography.title, { color: colors.label }]}>{s.workout.title}</Text>
            <Body secondary>
              {clock((now - Date.parse(s.workout.started_at)) / 1000)} ·{' '}
              {s.sets.filter((x) => x.completed_at !== null).length} of {s.sets.length} sets done
            </Body>
            <Button title="Resume" onPress={go} />
          </View>
        </Card>
      ) : (
        <Button
          title="Quick start"
          onPress={() => {
            void live.quickStart().then(go);
          }}
        />
      )}

      <SectionHeader>Routines</SectionHeader>
      <Card>
        {snap.routines.length === 0 ? (
          <View style={{ padding: space.l }}>
            <Body secondary>No routines yet. Make one under Manage routines, or on the web.</Body>
          </View>
        ) : (
          snap.routines.map((r, i) => (
            <Pressable
              key={r.id}
              accessibilityRole="button"
              accessibilityLabel={`Start ${r.title}`}
              disabled={!!s}
              onPress={() => {
                void live.startRoutine(r.id).then(go);
              }}
              style={({ pressed }) => [
                styles.row,
                i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
                { opacity: s ? 0.4 : pressed ? 0.6 : 1 },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[typography.body, { color: colors.label }]} numberOfLines={1}>
                  {r.title}
                </Text>
                <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                  {counts.get(r.id) ?? 0} exercises
                </Text>
              </View>
              <Text style={[typography.body, { color: colors.kcal, fontWeight: '600' }]}>Start</Text>
            </Pressable>
          ))
        )}
      </Card>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/routines')}
        style={({ pressed }) => [styles.manage, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={[typography.body, { color: colors.kcal, fontWeight: '600' }]}>Manage routines</Text>
      </Pressable>
      {snap.catalogVersion === null && snap.routines.length > 0 ? (
        <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
          The exercise catalog hasn’t downloaded yet. You can still start a routine; its catalog exercises
          show as “Exercise” until the catalog arrives, then get their names.
        </Text>
      ) : null}
      {s ? (
        <Text style={[typography.footnote, styles.hint, { color: colors.secondaryLabel }]}>
          Finish or discard the workout in progress to start another.
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
  },
  hint: { marginTop: space.s, marginHorizontal: space.l },
  manage: { minHeight: layout.minTouch, justifyContent: 'center', marginHorizontal: space.l },
});
