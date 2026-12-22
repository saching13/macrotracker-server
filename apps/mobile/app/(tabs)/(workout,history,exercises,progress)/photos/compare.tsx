import { useLocalSearchParams } from 'expo-router';
import { CompareScreen } from '../../../../src/photos/ui/compare-screen';

export default function CompareRoute() {
  const { before, after } = useLocalSearchParams<{ before?: string; after?: string }>();
  return <CompareScreen before={before || undefined} after={after || undefined} />;
}
