import { apple } from '@macrotracker/design-tokens';
import type { ReactNode } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { usePageBottomInset } from './inset.tsx';
import { closeOpenSwipe } from './swipe.tsx';
import { AppText } from './text.tsx';
import { useAppTheme } from './theme.tsx';

const { listRadius, margin } = apple.metrics;
/** The space between sections, as in `Page`. */
const GAP = 24;

export interface GroupedSection<T> {
  key: string;
  title: string;
  data: readonly T[];
}

/**
 * `Page` and `Section` for a list that can be thousands of rows long: only
 * the rows near the screen are rendered. It scrolls by itself, so don't put
 * it in a `Page`.
 */
export function GroupedList<T>({
  sections,
  keyOf,
  renderRow,
  empty,
  header,
  bottomRoom = 0,
}: {
  sections: readonly GroupedSection<T>[];
  keyOf: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  /** Instead of the sections when there are none. */
  empty: ReactNode;
  /** Above the first section, scrolling with it. */
  header?: ReactNode;
  /** Extra room under the last row, for something that floats over the list. */
  bottomRoom?: number;
}) {
  const { colors } = useAppTheme();
  const bottom = usePageBottomInset();
  return (
    <SectionList<T, GroupedSection<T>>
      testID="grouped-list"
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={{ padding: margin, paddingBottom: bottom + margin * 2 + bottomRoom }}
      contentInsetAdjustmentBehavior="automatic"
      onScrollBeginDrag={closeOpenSwipe}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      stickySectionHeadersEnabled={false}
      sections={sections}
      keyExtractor={keyOf}
      ListHeaderComponent={header ? <View style={styles.top}>{header}</View> : undefined}
      ListEmptyComponent={<>{empty}</>}
      renderSectionHeader={({ section }) => (
        <AppText
          variant="headline"
          color="secondaryLabel"
          accessibilityRole="header"
          style={[styles.title, section.key === sections[0]?.key ? null : styles.next]}
        >
          {section.title}
        </AppText>
      )}
      renderItem={({ item, index, section }) => {
        const top = index === 0 ? listRadius : 0;
        const end = index === section.data.length - 1 ? listRadius : 0;
        return (
          <View
            testID="grouped-row"
            style={[
              styles.row,
              {
                backgroundColor: colors.secondaryGroupedBackground,
                borderTopLeftRadius: top,
                borderTopRightRadius: top,
                borderBottomLeftRadius: end,
                borderBottomRightRadius: end,
              },
            ]}
          >
            {index > 0 ? (
              <View testID="separator" style={[styles.separator, { backgroundColor: colors.separator }]} />
            ) : null}
            {renderRow(item)}
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  top: { paddingBottom: GAP },
  title: { paddingHorizontal: margin, paddingBottom: 7 },
  next: { paddingTop: GAP },
  row: { borderCurve: 'continuous', overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: margin },
});
