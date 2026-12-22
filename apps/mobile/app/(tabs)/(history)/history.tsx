import { useRouter } from 'expo-router';
import { HistoryScreen } from '../../../src/history/ui/history-screen';
import { SettingsButton } from '../../../src/navigation/settings-button';

export default function HistoryRoute() {
  const router = useRouter();
  return (
    <>
      <SettingsButton
        before={[{ icon: 'calendar', label: 'Calendar', onPress: () => router.push('/calendar') }]}
      />
      <HistoryScreen />
    </>
  );
}
