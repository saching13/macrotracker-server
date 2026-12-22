import { HeaderActions } from '@macrotracker/native-ui';
import { useCloseLive } from '../src/navigation/close-live';
import { LiveScreen } from '../src/workout/ui/live-screen';

/** The live workout, over everything. Minimizing keeps the session going. */
export default function LiveWorkoutRoute() {
  const close = useCloseLive();
  return (
    <>
      <HeaderActions placement="left" actions={[{ icon: 'minimize', label: 'Minimize', onPress: close }]} />
      <LiveScreen />
    </>
  );
}
