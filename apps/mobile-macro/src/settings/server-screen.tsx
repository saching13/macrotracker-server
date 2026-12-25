import { OtherAccountSection, describeSync } from '@macrotracker/mobile-core';
import { AppButton, ListRow, Page, Section } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { usePhotoSync, usePhotoSyncRun, useSyncNow, useUnsyncedPhotos } from '../photos/provider';
import { PHOTOS_STAY } from '../photos/words';
import { useSession } from '../session';
import { useSyncStatus } from '../sync/provider';
import { useAllSync } from './waiting';
import { DATA, changes, connection, notUploaded, syncedAgo, useNow } from './words';

/** Settings › Server: where it is, whether it answers, what hasn't reached it, and Change Server. */
export function ServerScreen() {
  const router = useRouter();
  const { serverUrl } = useSession();
  const s = useSyncStatus();
  const { pending } = useAllSync();
  const photos = usePhotoSync();
  const rejected = s.rejected + (usePhotoSyncRun()?.rejected ?? 0);
  const theirPhotos = useUnsyncedPhotos();
  const syncAll = useSyncNow();
  const now = useNow(s.lastSyncedAt);
  // "Connected" should be true now, not when the app last had something to send.
  const { available, syncNow } = s;
  useEffect(() => {
    if (available) syncNow();
  }, [available, syncNow]);

  const waiting = s.phase === 'offline' ? 'Changes are kept on this phone until the server answers.' : null;
  const why = s.dbError ? 'The diary on this phone couldn’t be opened.' : describeSync(s, now).detail;
  return (
    <Page>
      <Section footer={(s.phase === 'offline' ? waiting : why) ?? undefined}>
        <ListRow title="Address" value={serverUrl ?? ''} testID="server-address" />
        <ListRow title="Status" value={connection(s)} testID="server-status" />
        <ListRow title="Last Sync" value={capital(syncedAgo(s.lastSyncedAt, now) ?? 'never')} />
        <ListRow title="Not Synced" value={pending === 0 ? 'None' : changes(pending)} />
      </Section>
      {rejected > 0 ? (
        <Section footer="The server didn’t accept these changes. This phone shows what the server has instead.">
          <ListRow title="Refused by the Server" value={changes(rejected)} />
        </Section>
      ) : null}
      {photos.served ? null : (
        <Section footer={PHOTOS_STAY}>
          <ListRow title="Photos" value="On This Phone" />
        </Section>
      )}
      <AppButton
        title={s.phase === 'syncing' ? 'Syncing…' : 'Sync Now'}
        kind="tinted"
        disabled={!s.available || s.phase === 'syncing'}
        testID="server-sync"
        onPress={syncAll}
      />
      <OtherAccountSection s={s} data={DATA} alsoDeletes={notUploaded(theirPhotos)} />
      <Section footer="You’ll sign in at the new address. If it’s the same account, such as your server at a new address, everything on this phone stays. With another account, the app asks before replacing what’s on this phone.">
        <ListRow
          title="Change Server"
          tone="tint"
          testID="server-change"
          onPress={() => router.navigate('/change-server')}
        />
      </Section>
    </Page>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
