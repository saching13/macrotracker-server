import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError, newId, type Schemas, unwrap } from '../../api/client';
import { useAuth } from '../../auth';
import { useInvalidateFitness } from './common';

/*
 * Routines in folders, and moved sessions: grouping and ordering as pure
 * functions with the phone's rules (apps/mobile/src/routines), and the hooks
 * that read and change them. Positions count within a folder and among
 * folders. A routine whose folder is gone shows outside any folder.
 */

export type Routine = Schemas['FitRoutine'];
export type Folder = Schemas['FitRoutineFolder'];

export interface Lists {
  folders: readonly Folder[];
  routines: readonly Routine[];
}
export interface RoutineGroup {
  /** Null: the routines in no folder. */
  folder: Folder | null;
  routines: Routine[];
}

/** Stands for the routines in no folder. */
export const NO_FOLDER = 'none';
export const groupKey = (g: RoutineGroup) => g.folder?.id ?? NO_FOLDER;

export const byPosition = <T extends { position: number; id: string }>(xs: readonly T[]): T[] =>
  [...xs].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The folder a routine shows in: its own, unless that folder is gone. */
const homeOf = (r: Routine, folders: readonly Folder[]) =>
  folders.some((f) => f.id === r.folder_id) ? r.folder_id : null;

const routinesIn = ({ folders, routines }: Lists, folder: string | null) =>
  byPosition(routines.filter((r) => homeOf(r, folders) === folder));

/** Folders in order, each with its routines in order, then the routines in no folder (when there are any). */
export function groupRoutines(lists: Lists): RoutineGroup[] {
  const groups: RoutineGroup[] = byPosition(lists.folders).map((folder) => ({
    folder,
    routines: routinesIn(lists, folder.id),
  }));
  const loose = routinesIn(lists, null);
  if (loose.length > 0 || groups.length === 0) groups.push({ folder: null, routines: loose });
  return groups;
}

// ── Moving ──

export type Move =
  | { what: 'routine' | 'folder'; id: string; by: -1 | 1 }
  | { what: 'to-folder'; id: string; folder: string | null };

export interface Change {
  id: string;
  position: number;
  folder_id?: string | null;
}

/** Swaps a row with its neighbor and numbers them 0, 1, 2…: the rows whose position changes. */
function shift(order: readonly { id: string; position: number }[], id: string, by: -1 | 1): Change[] {
  const rows = [...order];
  const i = rows.findIndex((r) => r.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= rows.length) return [];
  [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  return rows.flatMap((r, position) => (r.position === position ? [] : [{ id: r.id, position }]));
}

/** The rows a move changes: folders for a folder's, else routines. */
export function changesOf(lists: Lists, move: Move): Change[] {
  if (move.what === 'folder') return shift(byPosition(lists.folders), move.id, move.by);
  const routine = lists.routines.find((r) => r.id === move.id);
  if (!routine) return [];
  const home = homeOf(routine, lists.folders);
  if (move.what !== 'to-folder') return shift(routinesIn(lists, home), move.id, move.by);
  const { folder } = move;
  if (folder === home || (folder !== null && !lists.folders.some((f) => f.id === folder))) return [];
  const position = routinesIn(lists, folder).reduce((n, r) => Math.max(n, r.position + 1), 0);
  return [{ id: move.id, position, folder_id: folder }];
}

export function applyMove(lists: Lists, move: Move): Lists {
  const changes = new Map(changesOf(lists, move).map((c) => [c.id, c]));
  const apply = <T extends { id: string }>(rows: readonly T[]) =>
    rows.map((r) => ({ ...r, ...changes.get(r.id) }));
  return move.what === 'folder'
    ? { ...lists, folders: apply(lists.folders) }
    : { ...lists, routines: apply(lists.routines) };
}

// ── Reading and changing them ──

const routinesQuery = {
  queryKey: ['fitness', 'routines'],
  queryFn: () => unwrap(api.GET('/fitness/v1/routines')),
};
export const foldersQuery = {
  queryKey: ['fitness', 'routine-folders'],
  queryFn: () => unwrap(api.GET('/fitness/v1/routine-folders')),
};

export const useRoutines = () => useQuery(routinesQuery);
export const useFolders = () => useQuery(foldersQuery);

const cached = (qc: QueryClient): Lists | null => {
  const routines = qc.getQueryData<Schemas['FitRoutineList']>(routinesQuery.queryKey)?.routines;
  const folders = qc.getQueryData<Schemas['FitRoutineFolderList']>(foldersQuery.queryKey)?.folders;
  return routines && folders ? { routines, folders } : null;
};
const show = (qc: QueryClient, { routines, folders }: Lists) => {
  qc.setQueryData(routinesQuery.queryKey, { routines: [...routines] });
  qc.setQueryData(foldersQuery.queryKey, { folders: [...folders] });
};

/** One change to the routines or folders at a time, in the order they were asked for. */
const arranging = { mutationKey: ['fitness', 'arrange'], scope: { id: 'fitness-arrange' } };

/** Reads everything again, once no other change is waiting: it isn't in the server's answer yet. */
function useArranged() {
  const qc = useQueryClient();
  const invalidate = useInvalidateFitness();
  return () => (qc.isMutating({ mutationKey: arranging.mutationKey }) > 1 ? undefined : invalidate());
}

/**
 * Moves a routine or folder. The page shows it at once; the change is worked
 * out again from what the server has when its turn comes, so quick moves and
 * another device's changes add up.
 */
export function useMove() {
  const qc = useQueryClient();
  const arranged = useArranged();
  // The lists without the moves that aren't saved, to go back to.
  const saved = useRef<Lists | null>(null);
  // The mutation only knows its last move: one that failed before it must still be said.
  const [error, setError] = useState<Error | null>(null);
  const m = useMutation({
    ...arranging,
    onMutate: async (move: Move) => {
      const first = qc.isMutating({ mutationKey: arranging.mutationKey }) === 1;
      if (first) setError(null);
      await Promise.all([
        qc.cancelQueries({ queryKey: routinesQuery.queryKey }),
        qc.cancelQueries({ queryKey: foldersQuery.queryKey }),
      ]);
      const lists = cached(qc);
      if (!lists) return;
      if (first || !saved.current) saved.current = lists;
      show(qc, applyMove(lists, move));
    },
    mutationFn: async (move: Move) => {
      const [{ routines }, { folders }] = await Promise.all([
        routinesQuery.queryFn(),
        foldersQuery.queryFn(),
      ]);
      for (const { id, ...body } of changesOf({ routines, folders }, move)) {
        const params = { path: { id } };
        if (move.what === 'folder') {
          await unwrap(api.PATCH('/fitness/v1/routine-folders/{id}', { params, body }));
        } else await unwrap(api.PATCH('/fitness/v1/routines/{id}', { params, body }));
      }
    },
    onSuccess: (_, move) => {
      if (saved.current) saved.current = applyMove(saved.current, move);
    },
    onError: (e) => {
      setError(e);
      if (saved.current) show(qc, saved.current);
    },
    onSettled: () => {
      if (qc.isMutating({ mutationKey: arranging.mutationKey }) === 1) saved.current = null;
      return arranged();
    },
  });
  const reset = () => {
    if (!m.isPending) setError(null);
    m.reset();
  };
  return { ...m, error, reset };
}

/** Deleted here or, just before, on another device: both are what was asked for. */
async function unlessGone(request: Promise<unknown>) {
  try {
    await request;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}

export function useDeleteRoutine() {
  return useMutation({
    ...arranging,
    mutationFn: (id: string) =>
      unlessGone(unwrap(api.DELETE('/fitness/v1/routines/{id}', { params: { path: { id } } }))),
    onSuccess: useArranged(),
  });
}

export function useDeleteFolder() {
  return useMutation({
    ...arranging,
    mutationFn: (id: string) =>
      unlessGone(unwrap(api.DELETE('/fitness/v1/routine-folders/{id}', { params: { path: { id } } }))),
    onSuccess: useArranged(),
  });
}

/** Renames a folder, or makes it, last, when there's none with that id. */
export function useSaveFolder() {
  return useMutation({
    ...arranging,
    mutationFn: ({ id, title, isNew }: { id: string; title: string; isNew: boolean }) =>
      isNew
        ? unwrap(api.POST('/fitness/v1/routine-folders', { body: { id, title } }))
        : unwrap(
            api.PATCH('/fitness/v1/routine-folders/{id}', { params: { path: { id } }, body: { title } }),
          ),
    onSuccess: useArranged(),
  });
}

// ── Which folders are open ──

/** The first time: the folder of the routine done last (`workouts` is newest first), else the first one. */
export function firstOpen(
  groups: readonly RoutineGroup[],
  workouts: readonly { routine_id: string | null }[],
): string[] {
  const home = new Map(groups.flatMap((g) => g.routines.map((r) => [r.id, groupKey(g)] as const)));
  const last = workouts.map((w) => w.routine_id && home.get(w.routine_id)).find(Boolean);
  if (last) return [last];
  return groups[0] ? [groupKey(groups[0])] : [];
}

/**
 * The open folders without those that are gone. Their routines are now under
 * Not in a Folder, so that opens in their place.
 */
export function stillOpen(stored: readonly string[], groups: readonly RoutineGroup[]): string[] {
  const keys = new Set([NO_FOLDER, ...groups.map(groupKey)]);
  const open = stored.filter((k) => keys.has(k));
  return open.length < stored.length && !open.includes(NO_FOLDER) ? [...open, NO_FOLDER] : open;
}

function readOpen(key: string): string[] | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return Array.isArray(v) ? v.filter((k) => typeof k === 'string') : null;
  } catch {
    return null;
  }
}

/** Kept in this browser for the account. Null until it's known; `groups` is null while loading. */
export function useOpenFolders(groups: readonly RoutineGroup[] | null) {
  const { session } = useAuth();
  const key = `fitness.open-folders.${session?.user.id ?? ''}`;
  const [stored, setStored] = useState(() => readOpen(key));
  const hasFolders = groups?.some((g) => g.folder) ?? false;
  const workouts = useQuery({
    queryKey: ['fitness', 'last-routines'],
    queryFn: () => unwrap(api.GET('/fitness/v1/workouts', { params: { query: { limit: 20 } } })),
    enabled: stored === null && hasFolders,
  });
  // Decided once, so nothing opens or closes by itself as the lists change.
  if (stored === null && groups && !(hasFolders && workouts.isPending)) {
    setStored(firstOpen(groups, workouts.data?.workouts ?? []));
  }
  const open = groups && stored && stillOpen(stored, groups);
  const save = (next: string[]) => {
    setStored(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Not allowed or full: it's only remembered until the page closes.
    }
  };
  return {
    open,
    toggle: (k: string) => {
      if (open) save(open.includes(k) ? open.filter((x) => x !== k) : [...open, k]);
    },
    openFolder: (k: string) => save([...(open ?? []).filter((x) => x !== k), k]),
  };
}

// ── The schedule ──

export const scheduleQuery = {
  queryKey: ['fitness', 'schedule'],
  queryFn: () => unwrap(api.GET('/fitness/v1/schedule')),
};
export const useSchedule = () => useQuery(scheduleQuery);

const deleteMove = (id: string) =>
  unlessGone(unwrap(api.DELETE('/fitness/v1/schedule/moves/{id}', { params: { path: { id } } })));

/**
 * Moves the session due on `from` to another day: one move per day, so an
 * earlier one is replaced and other devices' duplicates go. Back on its own
 * day, no move is left. Returns the move's id.
 */
export function useMoveSession() {
  return useMutation({
    mutationFn: async ({ from, to }: { from: string; to: string }) => {
      const { moves } = await scheduleQuery.queryFn();
      const same = moves.filter((m) => m.from_date === from).map((m) => m.id);
      const id = same[0] ?? newId();
      if (to !== from) {
        await unwrap(api.POST('/fitness/v1/schedule/moves', { body: { id, from_date: from, to_date: to } }));
      }
      for (const other of same) if (to === from || other !== id) await deleteMove(other);
      return id;
    },
    onSuccess: useInvalidateFitness(),
  });
}

/** Puts back the sessions moved from any of these days. */
export function usePutBack() {
  return useMutation({
    mutationFn: async (days: string[]) => {
      const { moves } = await scheduleQuery.queryFn();
      for (const m of moves) if (days.includes(m.from_date)) await deleteMove(m.id);
    },
    onSuccess: useInvalidateFitness(),
  });
}

export function useUndoMove() {
  return useMutation({ mutationFn: deleteMove, onSuccess: useInvalidateFitness() });
}

// ── Focus ──

/**
 * For a change that takes the focused button off the page (a routine moved to
 * another folder, a deleted row): the focus then goes to the first row still
 * there, by its `data-row`, or to the page's title. Forgotten once the person
 * does something else.
 */
export function useKeepFocus() {
  const rows = useRef<string[] | null>(null);
  useEffect(() => {
    const forget = () => {
      rows.current = null;
    };
    document.addEventListener('pointerdown', forget, true);
    document.addEventListener('keydown', forget, true);
    return () => {
      document.removeEventListener('pointerdown', forget, true);
      document.removeEventListener('keydown', forget, true);
    };
  }, []);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (!rows.current || (at && at !== document.body)) return;
    const row = rows.current
      .map((id) => document.querySelector(`[data-row="${CSS.escape(id)}"]`))
      .find((r) => r !== null);
    const next = row?.querySelector<HTMLElement>('.menu-box > button') ?? row?.querySelector('button');
    (next ?? document.querySelector<HTMLElement>('main h1'))?.focus();
  });
  return useCallback((...ids: string[]) => {
    rows.current = ids;
  }, []);
}
