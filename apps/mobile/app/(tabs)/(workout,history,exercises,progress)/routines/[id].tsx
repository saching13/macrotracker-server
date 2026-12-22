import { useLocalSearchParams } from 'expo-router';
import { RoutineScreen } from '../../../../src/routines/ui/routine-screen';

export default function RoutineRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RoutineScreen id={id} />;
}
