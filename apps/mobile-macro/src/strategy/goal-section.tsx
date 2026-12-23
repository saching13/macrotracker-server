import { AppText, ListRow, MenuRow, ProgressBar, Section, useLargeText } from '@macrotracker/native-ui';
import { plan } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { routes } from '../navigation/routes';
import { goalDetail, goalTitle } from '../plan/words';
import { useWeightUnit } from '../ui/weight';

/** The current goal and how far along it is; its row opens the menu. */
export function GoalSection({
  goal,
  trendKg,
  today,
}: {
  goal: plan.GoalRow | null;
  trendKg: number | null;
  today: string;
}) {
  const router = useRouter();
  const w = useWeightUnit();
  const large = useLargeText();
  if (goal === null) {
    return (
      <Section title="Goal">
        <ListRow title="Set a Goal" tone="tint" onPress={() => router.navigate(routes.goal('new'))} />
      </Section>
    );
  }
  const detail = goalDetail(goal, trendKg, today, w);
  const progress = trendKg === null ? null : plan.goalProgress(goal, trendKg, today);
  // There's progress only between a start and a target.
  const ends = progress && {
    start: w.format(goal.start_weight_kg!),
    target: w.format(goal.target_weight_kg!),
  };
  return (
    <Section title="Goal">
      <MenuRow
        testID="goal"
        title={goalTitle(goal, trendKg, w)}
        items={[
          {
            key: 'edit',
            title: 'Edit Goal',
            icon: 'edit',
            onPress: () => router.navigate(routes.goal('edit')),
          },
          { key: 'new', title: 'New Goal', icon: 'add', onPress: () => router.navigate(routes.goal('new')) },
        ]}
      />
      {detail === null && ends === null ? null : (
        <View
          accessible
          accessibilityLabel={[ends && `From ${ends.start} to ${ends.target}`, detail]
            .filter(Boolean)
            .join('. ')}
          style={styles.progress}
        >
          {progress && ends ? (
            <>
              <ProgressBar share={progress.share} />
              <View style={large ? null : styles.ends}>
                <AppText variant="footnote" color="secondaryLabel">
                  Start {ends.start}
                </AppText>
                <AppText variant="footnote" color="secondaryLabel">
                  Target {ends.target}
                </AppText>
              </View>
            </>
          ) : null}
          {detail === null ? null : <AppText variant="subheadline">{detail}</AppText>}
        </View>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  progress: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
});
