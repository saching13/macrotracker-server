import { HeaderActions, type HeaderAction } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';

/** Settings in a tab root's navigation bar, after the screen's own buttons. */
export function SettingsButton({ before = [] }: { before?: readonly HeaderAction[] }) {
  const router = useRouter();
  // `navigate`, not `push`: a double tap opens one.
  return (
    <HeaderActions
      actions={[
        ...before,
        { icon: 'account', label: 'Settings', onPress: () => router.navigate('/settings') },
      ]}
    />
  );
}
