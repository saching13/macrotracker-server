import { useLocalSearchParams } from 'expo-router';
import { WorkoutDetail } from '../../../../../src/history/ui/workout-detail';

export default function WorkoutDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <WorkoutDetail id={id} />;
}
