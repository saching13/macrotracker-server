import Ionicons from '@expo/vector-icons/Ionicons';
import { layout, radius, sectionHeaderLetterSpacing, space, typography } from '@macrotracker/design-tokens';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Loading, StackPage } from '../../stack-page';
import { useTheme } from '../../theme';
import { Body, Button, Card } from '../../ui';
import type { LocalWrite } from '../../sync/types';
import { useLiveWorkout } from '../../workout/provider';
import { byPosition } from '../../workout/session';
import type { RoutineFolderRow, RoutineRow } from '../../workout/types';
import { ActionSheet, type SheetAction, Sheet } from '../../workout/ui/sheet';
import { deleteRoutineWrites, loadRoutine } from '../editor';
import {
  deleteFolder,
  groupRoutines,
  moveFolder,
  moveRoutine,
  moveToFolder,
  newFolder,
  renameFolder,
} from '../list';
import { describeSchedule } from '../planned';

type Naming = { mode: 'new' } | { mode: 'rename'; folder: RoutineFolderRow } | null;

/**
 * Folders of routines: open a routine to edit it, reorder, move between
 * folders, delete (a folder's routines stay, outside any folder). Every change
 * is a local write that syncs; nothing waits on the network.
 */
export function RoutinesScreen() {
  const { live, snap } = useLiveWorkout();
  const router = useRouter();
  const { colors } = useTheme();
  const [routineMenu, setRoutineMenu] = useState<RoutineRow | null>(null);
  const [folderMenu, setFolderMenu] = useState<RoutineFolderRow | null>(null);
  const [moving, setMoving] = useState<RoutineRow | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; label: string; run: () => void } | null>(null);
  const [naming, setNaming] = useState<Naming>(null);
  const [error, setError] = useState<string | null>(null);
  if (!live || !snap?.loaded) return <Loading title="Routines" />;

  const { folders, routines } = snap;
  const groups = groupRoutines(folders, routines);
  const counts = new Map<string, number>();
  for (const re of snap.routineExercises) counts.set(re.routine_id, (counts.get(re.routine_id) ?? 0) + 1);

  const save = (writes: LocalWrite[]) => {
    setError(null);
    live.save(writes).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const open = (id: string, folder?: string | null) =>
    router.push({ pathname: '/routines/[id]', params: folder ? { id, folder } : { id } });

  const siblings = (r: RoutineRow) =>
    groups.find((g) => g.routines.some((x) => x.id === r.id))?.routines ?? [];
  const routineActions: SheetAction[] = routineMenu
    ? [
        {
          label: 'Start workout',
          disabled: !!snap.session,
          onPress: () => {
            setError(null);
            live
              .startRoutine(routineMenu.id)
              .then((started) => {
                if (started) router.navigate('/workout');
                else setError(live.getSnapshot().error ?? 'Couldn’t start the workout.');
              })
              .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
          },
        },
        { label: 'Edit', onPress: () => open(routineMenu.id) },
        {
          label: 'Move up',
          disabled: siblings(routineMenu)[0]?.id === routineMenu.id,
          onPress: () => save(moveRoutine(folders, routines, routineMenu.id, -1)),
        },
        {
          label: 'Move down',
          disabled: siblings(routineMenu).at(-1)?.id === routineMenu.id,
          onPress: () => save(moveRoutine(folders, routines, routineMenu.id, 1)),
        },
        {
          label: 'Move to folder…',
          disabled: folders.length === 0,
          afterClose: true,
          onPress: () => setMoving(routineMenu),
        },
        {
          label: 'Delete routine',
          tone: 'danger',
          afterClose: true,
          onPress: () =>
            setConfirm({
              title: `Delete “${routineMenu.title}”?`,
              label: 'Delete routine',
              run: () => {
                const d = loadRoutine(snap, routineMenu.id);
                if (d) save(deleteRoutineWrites(d));
              },
            }),
        },
      ]
    : [];
  const ordered = byPosition(folders);
  const folderActions: SheetAction[] = folderMenu
    ? [
        { label: 'New routine here', onPress: () => open(randomUUID(), folderMenu.id) },
        {
          label: 'Rename',
          afterClose: true,
          onPress: () => setNaming({ mode: 'rename', folder: folderMenu }),
        },
        {
          label: 'Move up',
          disabled: ordered[0]?.id === folderMenu.id,
          onPress: () => save(moveFolder(folders, folderMenu.id, -1)),
        },
        {
          label: 'Move down',
          disabled: ordered.at(-1)?.id === folderMenu.id,
          onPress: () => save(moveFolder(folders, folderMenu.id, 1)),
        },
        {
          label: 'Delete folder',
          tone: 'danger',
          afterClose: true,
          onPress: () =>
            setConfirm({
              title: `Delete the folder “${folderMenu.title}”? Its routines are kept.`,
              label: 'Delete folder',
              run: () => save(deleteFolder(folders, routines, folderMenu.id)),
            }),
        },
      ]
    : [];
  const moveActions: SheetAction[] = moving
    ? [
        ...ordered.map((f) => ({
          key: f.id,
          label: `${moving.folder_id === f.id ? '✓ ' : ''}${f.title}`,
          onPress: () => save(moveToFolder(folders, routines, moving.id, f.id)),
        })),
        {
          key: 'no-folder',
          label: 'No folder',
          onPress: () => save(moveToFolder(folders, routines, moving.id, null)),
        },
      ]
    : [];

  return (
    <StackPage title="Routines">
      <View style={styles.buttons}>
        <View style={{ flex: 1 }}>
          <Button title="New routine" onPress={() => open(randomUUID())} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="New folder" tone="tonal" onPress={() => setNaming({ mode: 'new' })} />
        </View>
      </View>
      {error ? (
        <Text style={[typography.footnote, { color: colors.danger, marginTop: space.m }]}>{error}</Text>
      ) : null}

      {groups.map((g) => (
        <View key={g.folder?.id ?? 'none'}>
          <View style={styles.groupHeader}>
            <Text
              style={[
                typography.footnote,
                { flex: 1, color: colors.secondaryLabel, letterSpacing: sectionHeaderLetterSpacing },
              ]}
            >
              {(g.folder?.title ?? (folders.length ? 'Not in a folder' : 'My routines')).toUpperCase()}
            </Text>
            {g.folder ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${g.folder.title} folder options`}
                onPress={() => setFolderMenu(g.folder)}
                hitSlop={8}
                style={styles.icon}
              >
                <Ionicons name="ellipsis-horizontal" size={20} color={colors.secondaryLabel} />
              </Pressable>
            ) : null}
          </View>
          <Card>
            {g.routines.length === 0 ? (
              <View style={{ padding: space.l }}>
                <Body secondary>{g.folder ? 'No routines in this folder.' : 'No routines yet.'}</Body>
              </View>
            ) : (
              g.routines.map((r, i) => (
                <View
                  key={r.id}
                  style={[
                    styles.row,
                    i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${r.title}`}
                    onPress={() => open(r.id)}
                    style={({ pressed }) => [{ flex: 1, opacity: pressed ? 0.6 : 1 }]}
                  >
                    <Text style={[typography.body, { color: colors.label }]} numberOfLines={1}>
                      {r.title}
                    </Text>
                    <Text style={[typography.footnote, { color: colors.secondaryLabel }]}>
                      {counts.get(r.id) ?? 0} exercises
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${r.title} options`}
                    onPress={() => setRoutineMenu(r)}
                    hitSlop={8}
                    style={styles.icon}
                  >
                    <Ionicons name="ellipsis-horizontal" size={20} color={colors.label} />
                  </Pressable>
                </View>
              ))
            )}
          </Card>
        </View>
      ))}

      <Text
        style={[
          typography.footnote,
          styles.groupHeader,
          { color: colors.secondaryLabel, letterSpacing: sectionHeaderLetterSpacing },
        ]}
      >
        SCHEDULE
      </Text>
      <Card>
        <View style={{ padding: space.l, gap: space.xs }}>
          {snap.schedule ? (
            <>
              <Body>{snap.schedule.mode === 'weekly' ? 'Weekly' : 'Rotation'}</Body>
              {describeSchedule(snap.schedule, routines).map((line, i) => (
                <Body key={`${i}-${line}`} secondary>
                  {line}
                </Body>
              ))}
            </>
          ) : (
            <Body secondary>No schedule in use.</Body>
          )}
          <View style={{ marginTop: space.s }}>
            <Button
              title={snap.schedule ? 'Edit schedule' : 'Plan a schedule'}
              tone="tonal"
              onPress={() => router.push('/schedule')}
            />
          </View>
        </View>
      </Card>

      <ActionSheet
        visible={routineMenu !== null}
        onClose={() => setRoutineMenu(null)}
        title={routineMenu?.title ?? ''}
        actions={routineActions}
      />
      <ActionSheet
        visible={folderMenu !== null}
        onClose={() => setFolderMenu(null)}
        title={folderMenu?.title ?? ''}
        actions={folderActions}
      />
      <ActionSheet
        visible={moving !== null}
        onClose={() => setMoving(null)}
        title="Move to folder"
        actions={moveActions}
      />
      <ActionSheet
        visible={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm?.title ?? ''}
        actions={confirm ? [{ label: confirm.label, tone: 'danger', onPress: confirm.run }] : []}
      />
      <NameSheet
        naming={naming}
        onClose={() => setNaming(null)}
        onSave={(title) => {
          if (naming?.mode === 'rename') save(renameFolder(folders, naming.folder.id, title));
          else save(newFolder(folders, randomUUID(), title));
          setNaming(null);
        }}
      />
    </StackPage>
  );
}

function NameSheet({
  naming,
  onClose,
  onSave,
}: {
  naming: Naming;
  onClose: () => void;
  onSave: (title: string) => void;
}) {
  const { colors, scheme } = useTheme();
  const [title, setTitle] = useState('');
  const [shownFor, setShownFor] = useState<Naming>(null);
  if (naming !== shownFor) {
    setShownFor(naming);
    setTitle(naming?.mode === 'rename' ? naming.folder.title : '');
  }
  return (
    <Sheet
      visible={naming !== null}
      onClose={onClose}
      title={naming?.mode === 'rename' ? 'Rename folder' : 'New folder'}
    >
      <TextInput
        accessibilityLabel="Folder name"
        value={title}
        onChangeText={setTitle}
        placeholder="Name"
        maxLength={200}
        autoFocus
        placeholderTextColor={colors.tertiaryLabel}
        keyboardAppearance={scheme}
        style={[typography.body, styles.input, { color: colors.label, backgroundColor: colors.tertiaryFill }]}
      />
      <View style={[styles.buttons, { justifyContent: 'flex-end', marginTop: space.l }]}>
        <Button title="Cancel" tone="tonal" onPress={onClose} />
        <Button title="Save" disabled={!title.trim()} onPress={() => onSave(title)} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: space.m },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: space.xl,
    marginHorizontal: space.l,
    marginBottom: space.s,
  },
  icon: {
    minWidth: layout.minTouch,
    minHeight: layout.minTouch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    minHeight: layout.minTouch,
    paddingVertical: space.s,
    paddingLeft: space.l,
    paddingRight: space.s,
  },
  input: {
    minHeight: layout.minTouch,
    paddingHorizontal: space.l,
    borderRadius: radius.control,
  },
});
