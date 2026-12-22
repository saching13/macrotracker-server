import { useLocalSearchParams } from 'expo-router';
import { GymEditScreen } from '../../../src/settings/gym-edit';

export default function GymEditRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <GymEditScreen id={typeof id === 'string' && id ? id : 'new'} />;
}
