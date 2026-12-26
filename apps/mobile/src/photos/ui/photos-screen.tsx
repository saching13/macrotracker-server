import { ListRow, Page, Section } from '@macrotracker/native-ui';
import { PhotosGrid, type PhotosGridProps } from '@macrotracker/mobile-photos';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { localDateOf } from '../../workout/live';
import { useLiveWorkout } from '../../workout/provider';
import { moduleOn } from '../../workout/types';
import { useNow } from '../../workout/ui/use-now';

/** Progress photos by day, unless the `photos` module is off. */
export function PhotosScreen({
  pick,
}: {
  /** Tests: a fake camera and library. */
  pick?: PhotosGridProps['pick'];
}) {
  const { snap } = useLiveWorkout();
  const router = useRouter();
  const today = localDateOf(useNow(useIsFocused(), 60_000));
  return (
    <>
      <Stack.Screen options={{ title: 'Photos' }} />
      {snap?.loaded && !moduleOn(snap.prefs, 'photos') ? (
        <Page>
          <Section>
            <ListRow title="Progress photos are switched off. You can switch them on in Settings." />
          </Section>
        </Page>
      ) : (
        <PhotosGrid
          rows={snap?.loaded ? snap.photos : null}
          today={today}
          pick={pick}
          onOpen={(id, pose) =>
            router.push({ pathname: '/photos/[id]', params: pose ? { id, pose } : { id } })
          }
          onAdd={({ uri, width, height }) =>
            router.push({
              pathname: '/photos/add',
              params: { uri, width: String(width), height: String(height) },
            })
          }
          onCompare={(before, after) =>
            router.push(
              before && after
                ? { pathname: '/photos/compare', params: { before, after } }
                : '/photos/compare',
            )
          }
        />
      )}
    </>
  );
}
