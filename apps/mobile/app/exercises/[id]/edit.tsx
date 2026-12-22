import { useLocalSearchParams } from 'expo-router';
import { ExerciseEdit } from '../../../src/exercises/ui/exercise-edit';

/** A custom exercise's form; the id `new` makes one, with `pick` for the open picker. */
export default function ExerciseEditRoute() {
  const { id, pick } = useLocalSearchParams<{ id: string; pick?: string }>();
  return <ExerciseEdit id={id} pick={pick === '1'} />;
}
