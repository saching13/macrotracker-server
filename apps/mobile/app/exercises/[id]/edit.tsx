import { useLocalSearchParams } from 'expo-router';
import { ExerciseEdit } from '../../../src/exercises/ui/exercise-edit';

/** A custom exercise's form; the id `new` makes one. */
export default function ExerciseEditRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ExerciseEdit id={id} />;
}
