import { ErrorText, ListRow, Section } from '@macrotracker/native-ui';
import { StyleSheet, View } from 'react-native';
import { shown } from '../foods/numbers';
import type { Energy } from '../ui/energy';
import type { SharedRecipe } from './library';

/** What went wrong, and Try Again. */
export function TryAgain({ problem, onRetry }: { problem: string; onRetry: () => void }) {
  return (
    <View style={styles.problem}>
      <ErrorText>{problem}</ErrorText>
      <Section>
        <ListRow title="Try Again" tone="tint" onPress={onRetry} />
      </Section>
    </View>
  );
}

/** How many it's shared out over; a recipe with 0 is one. */
export const servingsOf = (r: { servings: number }) => (r.servings > 0 ? r.servings : 1);
export const servingsText = (n: number) => `${shown(n)} ${n === 1 ? 'serving' : 'servings'}`;
export const perServing = (r: { servings: number; total_kcal: number }, energy: Energy) =>
  `${energy.format(r.total_kcal / servingsOf(r))} ${energy.unit} per serving`;
export const sharedBy = (r: SharedRecipe) => (r.mine ? 'Shared by you' : `Shared by ${r.shared_by}`);

const styles = StyleSheet.create({ problem: { gap: 8 } });
