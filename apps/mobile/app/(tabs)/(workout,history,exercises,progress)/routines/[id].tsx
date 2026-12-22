import { useLocalSearchParams } from 'expo-router';
import { RoutineEditor } from '../../../../src/routines/ui/routine-editor';

export default function RoutineEditorRoute() {
  const { id, folder } = useLocalSearchParams<{ id: string; folder?: string }>();
  return <RoutineEditor id={id} folderId={folder ?? null} />;
}
