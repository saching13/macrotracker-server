import { space, typography } from '@macrotracker/design-tokens';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { dayLabel } from '../../routines/planned';
import { useTheme } from '../../theme';
import type { PhotoDay } from '../photos';
import { PhotoThumb } from './photo-image';

const COLUMNS = 3;

/** The photos by date, newest first, three to a row. */
export function PhotoGrid({
  days,
  today,
  onOpen,
}: {
  days: readonly PhotoDay[];
  today: string;
  onOpen: (id: string) => void;
}) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  // The page's side padding (space.l each side) and the gaps between columns.
  const size = Math.max(64, Math.floor((width - space.l * 2 - space.s * (COLUMNS - 1)) / COLUMNS));
  return (
    <View style={{ gap: space.l }}>
      {days.map((d) => (
        <View key={d.date} style={{ gap: space.s }} accessibilityLabel={`Photos on ${d.date}`}>
          <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
            {dayLabel(d.date, today)}
          </Text>
          <View style={styles.row}>
            {d.photos.map((p) => (
              <PhotoThumb key={p.id} row={p} size={size} onPress={() => onOpen(p.id)} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
});
