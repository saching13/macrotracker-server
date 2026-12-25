import { ListRow, Section } from '@macrotracker/native-ui';
import { Linking } from 'react-native';
import type { Permission } from './device';

/** That the phone doesn't let this app remind, and what to do about it. Nothing when it does. */
export function PermissionSection({
  permission,
  onAllow,
}: {
  permission: Permission | null;
  onAllow: () => void;
}) {
  if (permission === null || permission === 'granted') return null;
  return permission === 'ask' ? (
    <Section footer="Reminders can’t show until you allow notifications for MacroTracker.">
      <ListRow title="Allow Notifications" tone="tint" onPress={onAllow} />
    </Section>
  ) : (
    <Section footer="Notifications are off for MacroTracker, so reminders can’t show. In Settings, open Notifications and allow them.">
      <ListRow title="Open Settings" tone="tint" onPress={() => void Linking.openSettings()} />
    </Section>
  );
}
