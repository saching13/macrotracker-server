import {
  type PhotoSource,
  PhotosProvider as CoreProvider,
  type PhotosProviderProps as CoreProps,
} from '@macrotracker/mobile-photos';
import { useSession } from '../session';
import { useLocalData, useSyncStatus } from '../sync/provider';
import { useLiveWorkout } from '../workout/provider';
import { moduleOn } from '../workout/types';

export type PhotosProviderProps = Omit<CoreProps, 'source' | 'session'>;

/**
 * packages/mobile-photos on this app's rows and database. Uploads hold while
 * the `photos` module is off.
 */
export function PhotosProvider(props: PhotosProviderProps) {
  const { db, store } = useLocalData();
  const session = useSession();
  const { live, snap } = useLiveWorkout();
  const sync = useSyncStatus();
  const source: PhotoSource = {
    db,
    rows: () => {
      const now = live?.getSnapshot();
      return now?.loaded ? now.photos : null;
    },
    list: snap?.loaded ? snap.photos : null,
    write: async (writes) => {
      if (!live) throw new Error('The local database is not open');
      await live.save(writes);
    },
    exists: async (id) => {
      if (!store) throw new Error('The local database is not open');
      return (await store.rows('fit_progress_photos')).some((r) => r.id === id);
    },
    owner: async () => (store ? (await store.meta()).accountId : null),
    syncTick: `${sync.phase}:${sync.lastSyncedAt}`,
    enabled: snap?.loaded ? moduleOn(snap.prefs, 'photos') : false,
  };
  return <CoreProvider {...props} source={source} session={session} />;
}
