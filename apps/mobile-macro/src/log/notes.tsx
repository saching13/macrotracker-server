import { AppText, HeaderActions } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { formatDay } from '../ui/format';
import { useToday } from '../ui/today';
import type { LogParams } from './diary-date';

/** The day food is being logged to, when it isn't today. */
export function LoggingTo({ log: { date } }: { log: LogParams }) {
  const today = useToday();
  if (date === undefined || date === today) return null;
  return (
    <AppText variant="subheadline" color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
      {`Logging to ${formatDay(date)}`}
    </AppText>
  );
}

/** A sheet with nothing to do in it (loading, or what it was for is gone), and its way out. */
export function Closable({ children }: { children: ReactNode }) {
  const router = useRouter();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <>
      <HeaderActions placement="left" actions={[{ label: 'Close', onPress: close }]} />
      {children}
    </>
  );
}
