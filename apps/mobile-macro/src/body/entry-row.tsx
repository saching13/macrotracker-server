import {
  Icon,
  Menu,
  type MenuItem,
  RowContent,
  rowLabel,
  SwipeRow,
  useAppTheme,
} from '@macrotracker/native-ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

/** A day's weigh-in or measurement. Its menu, a swipe and a screen reader's action all delete it. */
export function EntryRow({
  day,
  value,
  source,
  noun,
  items = [],
  testID,
  onDelete,
}: {
  day: string;
  value: string;
  source?: string;
  /** What it is, in title case: "Weigh-In". */
  noun: string;
  /** More for its menu, before Delete. A screen reader has them as actions too. */
  items?: readonly (MenuItem & { onPress: () => void })[];
  testID: string;
  /** Whether it's gone; the row closes if not. */
  onDelete: () => Promise<boolean>;
}) {
  const { colors } = useAppTheme();
  // A new key puts a swiped row back.
  const [swipe, setSwipe] = useState(0);
  const remove = async () => {
    if (!(await onDelete())) setSwipe((n) => n + 1);
  };
  const menu = [
    ...items,
    {
      key: 'delete',
      title: `Delete ${noun}`,
      icon: 'trash' as const,
      destructive: true,
      onPress: () => void remove(),
    },
  ];
  return (
    <View
      accessible
      accessibilityLabel={rowLabel(day, value, source)}
      accessibilityActions={menu.map((i) => ({ name: i.key, label: i.title }))}
      onAccessibilityAction={(e) => menu.find((i) => i.key === e.nativeEvent.actionName)?.onPress()}
    >
      <SwipeRow
        key={swipe}
        action="Delete"
        accessibilityLabel={`Delete ${noun.toLowerCase()}, ${day}, ${value}`}
        onAction={() => void remove()}
      >
        <RowContent
          testID={testID}
          title={day}
          subtitle={source}
          value={value}
          accessory={
            <View style={styles.menu}>
              <Menu accessibilityLabel={`Options for ${day}, ${value}`} items={menu}>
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
