import { SessionProvider as CoreProvider } from '@macrotracker/mobile-core';
import type { ReactNode } from 'react';

export { useSession, type SessionState } from '@macrotracker/mobile-core';

/** The signed-in session. Installed phones have theirs saved under `mt.`: don't change the prefix. */
export function SessionProvider({ children }: { children: ReactNode }) {
  return <CoreProvider storagePrefix="mt">{children}</CoreProvider>;
}
