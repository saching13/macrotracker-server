import {
  AppText,
  ContextMenu,
  Icon,
  ListRow,
  Menu,
  type MenuItem,
  Section,
  confirm,
  useAppTheme,
  useLargeText,
} from '@macrotracker/native-ui';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { LocalWrite } from '../../sync/types';
import type { LiveSnapshot, LiveWorkout } from '../../workout/live';
import { byPosition } from '../../workout/session';
import type { RoutineFolderRow, RoutineRow } from '../../workout/types';
import { deleteRoutineWrites, loadRoutine } from '../editor';
import {
  type RoutineGroup,
  deleteFolder,
  groupRoutines,
  moveFolder,
  moveRoutine,
  renameFolder,
} from '../list';
import { NO_FOLDER, groupKey, useOpenFolders } from '../open-folders';

type AskName = (o: { title: string; initial?: string }) => Promise<string | null>;

/**
 * The routines, in folders that open and close in place. A folder is a quiet
 * line above its card, so the routines stand out. Every change is a local
 * write that syncs; nothing waits on the network.
 */
export function RoutineFolders({
  live,
  snap,
  save,
  askName,
  onStart,
}: {
  live: LiveWorkout;
  snap: LiveSnapshot;
  save: (writes: LocalWrite[]) => void;
  askName: AskName;
  onStart: (routineId: string) => void;
}) {
  const router = useRouter();
  const { folders, routines, routineExercises, exercises, past } = snap;
  const groups = useMemo(() => groupRoutines(folders, routines), [folders, routines]);
  const open = useOpenFolders(live.kv, groups, past.workouts);
  const previews = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const re of byPosition(routineExercises)) {
      const title = exercises.get(re.exercise_id)?.title ?? 'Exercise';
      by.set(re.routine_id, [...(by.get(re.routine_id) ?? []), title]);
    }
    return by;
  }, [routineExercises, exercises]);
  if (!open) return null;

  const edit = (id: string, folder?: string) =>
    router.push({ pathname: '/routines/[id]', params: folder ? { id, folder } : { id } });

  const routineItems = (r: RoutineRow, siblings: readonly RoutineRow[]): MenuItem[] => [
    { key: 'edit', title: 'Edit', icon: 'edit', onPress: () => edit(r.id) },
    {
      key: 'folder',
      title: 'Move to Folder',
      icon: 'folder',
      onPress: () => router.push({ pathname: '/move-routine', params: { id: r.id } }),
    },
    {
      key: 'up',
      title: 'Move Up',
      icon: 'up',
      disabled: siblings[0]?.id === r.id,
      onPress: () => save(moveRoutine(folders, routines, r.id, -1)),
    },
    {
      key: 'down',
      title: 'Move Down',
      icon: 'down',
      disabled: siblings.at(-1)?.id === r.id,
      onPress: () => save(moveRoutine(folders, routines, r.id, 1)),
    },
    {
      key: 'delete',
      title: 'Delete Routine',
      icon: 'trash',
      destructive: true,
      section: 1,
      onPress: async () => {
        if (!(await confirm({ title: `Delete “${r.title}”?`, action: 'Delete', destructive: true }))) return;
        const draft = loadRoutine(live.getSnapshot(), r.id);
        if (draft) save(deleteRoutineWrites(draft));
      },
    },
  ];

  const folderItems = (f: RoutineFolderRow): MenuItem[] => {
    const ordered = byPosition(folders);
    return [
      { key: 'new', title: 'New Routine', icon: 'add', onPress: () => edit(randomUUID(), f.id) },
      {
        key: 'rename',
        title: 'Rename',
        icon: 'edit',
        onPress: async () => {
          const name = await askName({ title: 'Rename Folder', initial: f.title });
          if (name) save(renameFolder(live.getSnapshot().folders, f.id, name));
        },
      },
      {
        key: 'up',
        title: 'Move Up',
        icon: 'up',
        disabled: ordered[0]?.id === f.id,
        onPress: () => save(moveFolder(folders, f.id, -1)),
      },
      {
        key: 'down',
        title: 'Move Down',
        icon: 'down',
        disabled: ordered.at(-1)?.id === f.id,
        onPress: () => save(moveFolder(folders, f.id, 1)),
      },
      {
        key: 'delete',
        title: 'Delete Folder',
        icon: 'trash',
        destructive: true,
        section: 1,
        onPress: async () => {
          const yes = await confirm({
            title: `Delete the folder “${f.title}”?`,
            message: 'Its routines are kept.',
            action: 'Delete',
            destructive: true,
          });
          if (!yes) return;
          const now = live.getSnapshot();
          save(deleteFolder(now.folders, now.routines, f.id));
        },
      },
    ];
  };

  const card = (g: RoutineGroup) => (
    <Section>
      {g.routines.length === 0 ? (
        <ListRow title="New Routine" tone="tint" onPress={() => edit(randomUUID(), g.folder?.id)} />
      ) : (
        g.routines.map((r) => (
          <RoutineRowView
            key={r.id}
            title={r.title}
            preview={previews.get(r.id)?.join(', ') ?? 'No exercises'}
            items={routineItems(r, g.routines)}
            startDisabled={snap.session !== null}
            onOpen={() => edit(r.id)}
            onStart={() => onStart(r.id)}
          />
        ))
      )}
    </Section>
  );

  if (folders.length === 0) return card(groups[0]!);
  return (
    <View style={styles.folders}>
      {groups.map((g) => {
        const key = groupKey(g);
        const isOpen = open.open.includes(key);
        return (
          <View key={key} style={styles.folder}>
            <FolderLine
              title={g.folder?.title ?? 'Not in a Folder'}
              count={g.routines.length}
              open={isOpen}
              onToggle={() => open.toggle(key)}
              items={key === NO_FOLDER || !g.folder ? null : folderItems(g.folder)}
            />
            {isOpen ? card(g) : null}
          </View>
        );
      })}
    </View>
  );
}

function FolderLine({
  title,
  count,
  open,
  onToggle,
  items,
}: {
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  items: readonly MenuItem[] | null;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.line}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${count} ${count === 1 ? 'routine' : 'routines'}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.5 : 1 }]}
      >
        <Icon name={open ? 'open' : 'chevron'} size={13} color={colors.secondaryLabel} />
        <AppText variant="subheadline" color="secondaryLabel" numberOfLines={2} style={styles.name}>
          {title}
        </AppText>
        <AppText variant="subheadline" color="secondaryLabel">
          {count}
        </AppText>
      </Pressable>
      {items ? (
        <Menu items={items} accessibilityLabel={`${title} folder options`}>
          <View style={styles.more}>
            <Icon name="more" size={18} color={colors.secondaryLabel} />
          </View>
        </Menu>
      ) : null}
    </View>
  );
}

function RoutineRowView({
  title,
  preview,
  items,
  startDisabled,
  onOpen,
  onStart,
}: {
  title: string;
  preview: string;
  items: readonly MenuItem[];
  startDisabled: boolean;
  onOpen: () => void;
  onStart: () => void;
}) {
  const { colors } = useAppTheme();
  const stacked = useLargeText();
  return (
    <View style={stacked ? null : styles.row}>
      <View style={stacked ? null : styles.open}>
        <ContextMenu items={items} accessibilityLabel={`${title}, ${preview}`} onPress={onOpen}>
          <View style={styles.text}>
            <AppText variant="headline">{title}</AppText>
            <AppText variant="footnote" color="secondaryLabel" numberOfLines={2}>
              {preview}
            </AppText>
          </View>
        </ContextMenu>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Start ${title}`}
        accessibilityState={{ disabled: startDisabled }}
        disabled={startDisabled}
        onPress={onStart}
        style={({ pressed }) => [
          styles.startArea,
          stacked && styles.startUnder,
          { opacity: startDisabled ? 0.4 : pressed ? 0.6 : 1 },
        ]}
      >
        <View style={[styles.start, { backgroundColor: colors.fill }]}>
          <AppText variant="subheadline" color="tintText" style={styles.startText}>
            Start
          </AppText>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  folders: { gap: 4 },
  folder: { gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center' },
  toggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingLeft: 16 },
  name: { flexShrink: 1 },
  more: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  open: { flex: 1 },
  text: { paddingLeft: 16, paddingVertical: 12, gap: 2 },
  startUnder: { alignItems: 'flex-start', paddingBottom: 12 },
  startArea: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  start: { minHeight: 32, justifyContent: 'center', borderRadius: 16, paddingHorizontal: 14 },
  startText: { fontWeight: '600' },
});
