import {
  ErrorText,
  HeaderActions,
  ListRow,
  Loading,
  Page,
  Section,
  useTextPrompt,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import type { LocalWrite } from '../../sync/types';
import { useLiveWorkout } from '../../workout/provider';
import { byPosition } from '../../workout/session';
import type { RoutineFolderRow } from '../../workout/types';
import { moveToFolder, newFolder } from '../list';

/** The folders to move a routine to, as a sheet. Picking one moves it and closes. */
export function MoveRoutineScreen({ id }: { id: string }) {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { prompt, element } = useTextPrompt();
  const [error, setError] = useState<string | null>(null);
  const cancel = (
    <HeaderActions placement="left" actions={[{ label: 'Cancel', onPress: () => router.back() }]} />
  );
  if (!live || !snap?.loaded) {
    return (
      <>
        {cancel}
        <Loading />
      </>
    );
  }
  const { folders, routines } = snap;
  const routine = routines.find((r) => r.id === id);
  if (!routine) {
    return (
      <>
        {cancel}
        <Page>
          <ErrorText>This routine was deleted.</ErrorText>
        </Page>
      </>
    );
  }
  // A folder deleted on another phone counts as none.
  const current = folders.some((f) => f.id === routine.folder_id) ? routine.folder_id : null;
  const save = async (writes: LocalWrite[]) => {
    setError(null);
    try {
      await live.save(writes);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const move = (to: string | null) => void save(moveToFolder(folders, routines, id, to));
  const moveToNew = async () => {
    const name = await prompt({ title: 'New Folder', placeholder: 'Name', action: 'Save' });
    if (!name) return;
    const now = live.getSnapshot();
    const made = newFolder(now.folders, randomUUID(), name);
    const folder = made.flatMap((w) => (w.op === 'upsert' ? [w.row as unknown as RoutineFolderRow] : []))[0];
    if (!folder) return;
    await save([...made, ...moveToFolder([...now.folders, folder], now.routines, id, folder.id)]);
  };
  return (
    <>
      {cancel}
      {element}
      <Page>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Section>
          {byPosition(folders).map((f) => (
            <ListRow key={f.id} title={f.title} selected={current === f.id} onPress={() => move(f.id)} />
          ))}
          <ListRow title="No Folder" selected={current === null} onPress={() => move(null)} />
        </Section>
        <Section>
          <ListRow title="New Folder" tone="tint" onPress={() => void moveToNew()} />
        </Section>
      </Page>
    </>
  );
}
