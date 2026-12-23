import { useStackOptions } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';

/** Choosing a recipe's ingredient, as one sheet: its food, then how much. Changing one opens only the second. */
export default function IngredientLayout() {
  return (
    <Stack screenOptions={useStackOptions()}>
      <Stack.Screen name="recipes/ingredient" options={{ title: 'Add Ingredient' }} />
      <Stack.Screen name="recipes/ingredient-amount" options={{ title: 'Add Ingredient' }} />
    </Stack>
  );
}
