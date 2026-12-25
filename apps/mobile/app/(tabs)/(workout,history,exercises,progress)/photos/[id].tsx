import type { PhotoPose } from '@macrotracker/mobile-photos';
import { useLocalSearchParams } from 'expo-router';
import { PhotoViewScreen } from '../../../../src/photos/ui/photo-view';

export default function PhotoRoute() {
  const { id, pose } = useLocalSearchParams<{ id: string; pose?: PhotoPose }>();
  return <PhotoViewScreen id={String(id)} pose={pose} />;
}
