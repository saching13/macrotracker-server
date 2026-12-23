import { ListRow } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';

/** In place of what's left, when there are no targets to measure against. */
export function TargetsRow() {
  const router = useRouter();
  return (
    <ListRow
      title="Set Up Targets"
      subtitle="See what’s left each day"
      onPress={() => router.navigate('/strategy')}
    />
  );
}
