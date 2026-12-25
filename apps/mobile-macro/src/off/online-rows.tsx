import { AppText, ListRow } from '@macrotracker/native-ui';
import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useOwnBarcodes } from '../data/hooks';
import type { FoodInput } from '../data/types';
import { useAnnounce } from '../ui/announce';
import { OFF_CREDIT, offFailureText } from './food';
import { useOffSearch } from './hooks';

/** A row of a list that holds more than one kind. */
export interface Row {
  key: string;
  row: ReactNode;
}

/** A line of text among the rows. */
export const note = (key: string, text: string): Row => ({
  key,
  row: (
    <AppText color="secondaryLabel" style={styles.note}>
      {text}
    </AppText>
  ),
});

/** What Open Food Facts has for `query`, live, as a list's rows; none for a search too short to ask. */
export function useOnlineRows(query: string, product: (p: FoodInput) => Row): Row[] {
  const own = useOwnBarcodes();
  const { search, retry } = useOffSearch(query);
  useAnnounce(search.state === 'failed' ? offFailureText(search.why) : null);
  if (search.state === 'searching') {
    return [
      {
        key: 'searching',
        row: (
          <View style={styles.searching}>
            <ActivityIndicator />
            <AppText color="secondaryLabel">Searching…</AppText>
          </View>
        ),
      },
    ];
  }
  if (search.state === 'failed') {
    return [
      note('failed', offFailureText(search.why)),
      { key: 'retry', row: <ListRow title="Try Again" tone="tint" onPress={retry} /> },
    ];
  }
  if (search.state === 'none') return [];
  // One that's an own food already isn't offered again, even if it has another name there.
  const more = search.foods.filter((p) => !p.barcode || !own?.has(p.barcode));
  return [
    ...(more.length > 0 ? more.map(product) : [note('no-products', 'No other products found.')]),
    {
      key: 'credit',
      row: (
        <AppText variant="footnote" color="secondaryLabel" style={styles.note}>
          {OFF_CREDIT}
        </AppText>
      ),
    },
  ];
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: 16, paddingVertical: 14 },
  searching: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16 },
});
