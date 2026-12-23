import { Stack } from 'expo-router';
import { Closable } from '../log/notes';
import { useFlowMode } from '../navigation/routes';
import { Placeholder } from '../ui/placeholder';

export function ProgramFlowScreen() {
  const mode = useFlowMode();
  return (
    <Closable>
      <Stack.Screen options={{ title: mode === 'edit' ? 'Edit Program' : 'New Program' }} />
      <Placeholder />
    </Closable>
  );
}
