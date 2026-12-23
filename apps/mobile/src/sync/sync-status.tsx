import { SyncSections as CoreSections, type SyncStatusInfo } from '@macrotracker/mobile-core';

export { describeSync, lastSynced } from '@macrotracker/mobile-core';

export type SyncStatusProps = SyncStatusInfo;

/** Account's sync rows, in this app's words. */
export function SyncSections({ s }: { s: SyncStatusProps }) {
  return <CoreSections s={s} data="fitness data" alsoDeletes="any photos not yet uploaded" />;
}
