import { apple } from '@macrotracker/design-tokens';
import { AppText, useAppTheme, useLargeText, usePageBottomInset } from '@macrotracker/native-ui';
import type { ReactNode } from 'react';
import { SectionList, StyleSheet, View, useWindowDimensions } from 'react-native';
import { dayLabel } from '../../history/feed';
import type { ProgressPhotoRow } from '../../workout/types';
import type { PhotoDay } from '../photos';
import { PhotoThumb } from './photo-image';

const { margin } = apple.metrics;
const GAP = 8;

/**
 * The photos by day, newest first, three to a row (two at large text sizes).
 * It scrolls by itself, and only loads the photos near the screen.
 */
export function PhotoGrid({
  days,
  names,
  today,
  onOpen,
  header,
  empty,
}: {
  days: readonly PhotoDay[];
  names: ReadonlyMap<string, string>;
  today: string;
  onOpen: (id: string) => void;
  /** Above the first day, scrolling with it. */
  header: ReactNode;
  /** Instead of the days when there are none. */
  empty: ReactNode;
}) {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const bottom = usePageBottomInset();
  const columns = useLargeText() ? 2 : 3;
  const size = Math.floor((width - margin * 2 - GAP * (columns - 1)) / columns);
  const sections = days.map((d) => ({
    key: d.date,
    title: d.date === today ? 'Today' : dayLabel(d.date, today),
    data: Array.from({ length: Math.ceil(d.photos.length / columns) }, (_, i) =>
      d.photos.slice(i * columns, (i + 1) * columns),
    ),
  }));
  return (
    <SectionList<ProgressPhotoRow[], (typeof sections)[number]>
      style={{ backgroundColor: colors.groupedBackground }}
      contentContainerStyle={{ padding: margin, paddingBottom: bottom + margin * 2 }}
      contentInsetAdjustmentBehavior="automatic"
      stickySectionHeadersEnabled={false}
      sections={sections}
      keyExtractor={(row) => row[0]!.id}
      ListHeaderComponent={<View style={styles.top}>{header}</View>}
      ListEmptyComponent={<>{empty}</>}
      renderSectionHeader={({ section }) => (
        <AppText variant="headline" color="secondaryLabel" accessibilityRole="header" style={styles.title}>
          {section.title}
        </AppText>
      )}
      renderSectionFooter={() => <View style={styles.end} />}
      renderItem={({ item }) => (
        <View style={styles.row}>
          {item.map((p) => (
            <PhotoThumb
              key={p.id}
              row={p}
              name={names.get(p.id) ?? 'Photo'}
              size={size}
              onPress={() => onOpen(p.id)}
            />
          ))}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  top: { gap: 24, paddingBottom: 24 },
  title: { paddingBottom: 7 },
  row: { flexDirection: 'row', gap: GAP, paddingBottom: GAP },
  end: { height: 24 - GAP },
});
