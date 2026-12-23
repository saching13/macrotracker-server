import { confirm, Icon, ListRow, Menu, notify, Page, Section, useAppTheme } from '@macrotracker/native-ui';
import type { plan } from '@macrotracker/shared';
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useGoals, usePlan } from '../data/plan-hooks';
import { useActions } from '../data/provider';
import { goalTitle } from '../plan/words';
import { DataNotice } from '../ui/data-notice';
import { fullDate } from '../ui/format';
import { useWeightUnit } from '../ui/weight';
import { SyncNoticePage } from '../ui/sync-notice';
import { goalDates } from './words';

/** The current goal, then every earlier one, to go back to or delete. */
export function PastGoalsScreen() {
  const { colors } = useAppTheme();
  const { reopenGoal, deleteGoal } = useActions();
  const w = useWeightUnit();
  const view = usePlan();
  const goals = useGoals();
  /** One question at a time. */
  const asking = useRef(false);
  if (!view || !goals) return <DataNotice />;
  if (!view.synced) return <SyncNoticePage />;

  const { goal: current, program, replay } = view;
  // Whatever its status says: two phones can each have left one active.
  const earlier = goals.filter((g) => g.id !== current?.id);

  const ask = async (question: Parameters<typeof confirm>[0], run: () => Promise<void>, failed: string) => {
    if (asking.current) return;
    asking.current = true;
    try {
      if (await confirm(question)) await run();
    } catch (e) {
      notify(failed, e instanceof Error ? e.message : String(e));
    } finally {
      asking.current = false;
    }
  };
  const reopen = (goal: plan.GoalRow, title: string) =>
    ask(
      {
        title: 'Reopen This Goal?',
        message: [
          `“${title}” becomes your current goal again.`,
          program ? 'This changes your targets, starting today.' : null,
          current ? 'The goal you have now moves to the earlier ones.' : null,
        ]
          .filter(Boolean)
          .join(' '),
        action: 'Reopen Goal',
      },
      () => reopenGoal(goal.id),
      'Couldn’t Reopen',
    );
  const remove = (goal: plan.GoalRow, title: string) =>
    ask(
      {
        title: 'Delete This Goal?',
        message: `“${title}” is deleted for good. Your diary, weigh-ins and targets stay.`,
        action: 'Delete Goal',
        destructive: true,
      },
      () => deleteGoal(goal.id),
      'Couldn’t Delete',
    );

  return (
    <Page>
      {current ? (
        <Section title="Current Goal">
          <ListRow
            title={goalTitle(current, replay?.estimate.trendWeightKg ?? null, w)}
            subtitle={`Started ${fullDate(current.start_date)}`}
          />
        </Section>
      ) : null}
      <Section title="Earlier Goals">
        {earlier.length === 0 ? <ListRow title="No earlier goals yet." /> : null}
        {earlier.map((g) => {
          // Today's trend says nothing about a goal that's over.
          const title = goalTitle(g, null, w);
          return (
            <ListRow
              key={g.id}
              testID={`goal-${g.id}`}
              title={title}
              subtitle={goalDates(g)}
              accessory={
                <Menu
                  accessibilityLabel={`More for ${title}, ${goalDates(g)}`}
                  items={[
                    {
                      key: 'reopen',
                      title: 'Reopen Goal',
                      icon: 'history',
                      onPress: () => void reopen(g, title),
                    },
                    {
                      key: 'delete',
                      title: 'Delete Goal',
                      icon: 'trash',
                      destructive: true,
                      onPress: () => void remove(g, title),
                    },
                  ]}
                >
                  <View style={styles.more}>
                    <Icon name="more" size={18} color={colors.tertiaryLabel} />
                  </View>
                </Menu>
              }
            />
          );
        })}
      </Section>
    </Page>
  );
}

const styles = StyleSheet.create({
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
