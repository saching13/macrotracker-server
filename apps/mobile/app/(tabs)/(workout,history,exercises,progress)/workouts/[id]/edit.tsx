import { useLocalSearchParams } from 'expo-router';
import { WorkoutEdit } from '../../../../../src/history/ui/workout-edit';

export default function WorkoutEditRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <WorkoutEdit id={id} />;
}
