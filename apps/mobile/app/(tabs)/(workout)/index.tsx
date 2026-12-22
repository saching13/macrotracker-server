import { SettingsButton } from '../../../src/navigation/settings-button';
import { TodayScreen } from '../../../src/workout/ui/today-screen';

export default function WorkoutRoute() {
  return (
    <>
      <SettingsButton />
      <TodayScreen />
    </>
  );
}
