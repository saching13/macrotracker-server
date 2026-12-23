import { Icon, Menu, RowContent, rowLabel, SwipeRow, useAppTheme } from '@macrotracker/native-ui';
import type { plan } from '@macrotracker/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dateLabel } from '../ui/format';
import type { WeightUnit } from '../ui/weight';
import { fromHealth } from './weights';

/** A weigh-in. Its menu, a swipe and a screen reader's action all delete it. */
export function WeightRowView({
  row,
  today,
  w,
  onDelete,
}: {
  row: plan.WeightRow;
  today: string;
  w: WeightUnit;
  /** Whether it's gone; the row closes if not. */
  onDelete: (row: plan.WeightRow) => Promise<boolean>;
}) {
  const { colors } = useAppTheme();
  // A new key puts a swiped row back.
  const [swipe, setSwipe] = useState(0);
  const remove = async () => {
    if (!(await onDelete(row))) setSwipe((n) => n + 1);
  };
  const day = dateLabel(row.local_date, today);
  const weight = w.format(row.weight_kg);
  const source = fromHealth(row) ? 'From Apple Health' : undefined;
  return (
    <View
      accessible
      accessibilityLabel={rowLabel(day, weight, source)}
      accessibilityActions={[{ name: 'delete', label: 'Delete Weigh-In' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'delete') void remove();
      }}
    >
      <SwipeRow
        key={swipe}
        action="Delete"
        accessibilityLabel={`Delete weigh-in, ${day}, ${weight}`}
        onAction={() => void remove()}
      >
        <RowContent
          testID={`weight-${row.id}-content`}
          title={day}
          subtitle={source}
          value={weight}
          accessory={
            <View style={styles.menu}>
              <Menu
                accessibilityLabel={`Options for ${day}, ${weight}`}
                items={[
                  {
                    key: 'delete',
                    title: 'Delete Weigh-In',
                    icon: 'trash',
                    destructive: true,
                    onPress: () => void remove(),
                  },
                ]}
              >
                <View style={styles.more}>
                  <Icon name="more" size={18} color={colors.tertiaryLabel} />
                </View>
              </Menu>
            </View>
          }
        />
      </SwipeRow>
    </View>
  );
}

const styles = StyleSheet.create({
  // A full tap area that doesn't make the row taller, with the dots near its edge.
  menu: { marginVertical: -10, marginRight: -12 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
