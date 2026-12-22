import { useLocalSearchParams } from 'expo-router';
import { PhotoEditScreen } from '../../../../src/photos/ui/photo-edit';

/** A new photo (`uri`, `width`, `height` from the picker) or an existing one's tags (`id`). */
export default function PhotoAddRoute() {
  const { uri, width, height, id } = useLocalSearchParams<{
    uri?: string;
    width?: string;
    height?: string;
    id?: string;
  }>();
  const picked =
    typeof uri === 'string' && uri ? { uri, width: Number(width) || 0, height: Number(height) || 0 } : null;
  return <PhotoEditScreen picked={picked} id={typeof id === 'string' && id ? id : null} />;
}
