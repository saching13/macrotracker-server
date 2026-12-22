import { useLocalSearchParams } from 'expo-router';
import { ExerciseScreen } from '../../../../src/exercises/ui/exercise-screen';

export default function ExerciseRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ExerciseScreen id={id} />;
}
