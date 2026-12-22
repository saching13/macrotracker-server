import { useLocalSearchParams } from 'expo-router';
import { MoveRoutineScreen } from '../src/routines/ui/move-routine';

export default function MoveRoutineRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <MoveRoutineScreen id={id} />;
}
