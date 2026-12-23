import { SessionProvider as CoreProvider } from '@macrotracker/mobile-core';
import type { ReactNode } from 'react';

export { useSession, type SessionState } from '@macrotracker/mobile-core';

/** Tells this app from Fitness on the same phone, in the account's list of devices. */
const deviceLabel = (phone: string) => `${phone} (MacroTracker)`;

/** The signed-in session, saved under `mtmacro.`: changing the prefix signs everyone out. */
export function SessionProvider({ children }: { children: ReactNode }) {
  return (
    <CoreProvider storagePrefix="mtmacro" deviceLabel={deviceLabel}>
      {children}
    </CoreProvider>
  );
}
