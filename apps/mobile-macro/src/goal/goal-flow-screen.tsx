import { Stack } from 'expo-router';
import { Closable } from '../log/notes';
import { useFlowMode } from '../navigation/routes';
import { Placeholder } from '../ui/placeholder';

export function GoalFlowScreen() {
  const mode = useFlowMode();
  return (
    <Closable>
      <Stack.Screen options={{ title: mode === 'edit' ? 'Edit Goal' : 'New Goal' }} />
      <Placeholder />
    </Closable>
  );
}
