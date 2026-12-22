import { SettingsButton } from '../../../src/navigation/settings-button';
import { ProgressScreen } from '../../../src/stats/ui/progress-screen';

export default function ProgressRoute() {
  return (
    <>
      <SettingsButton />
      <ProgressScreen />
    </>
  );
}
