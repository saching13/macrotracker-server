import { useLocalSearchParams } from 'expo-router';
import { PhotoViewScreen } from '../../../../src/photos/ui/photo-view';

export default function PhotoRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PhotoViewScreen id={String(id)} />;
}
