import type { LocalWrite } from '../sync/types';
import { byPosition } from '../workout/session';
import type { RoutineFolderRow, RoutineRow } from '../workout/types';

/*
 * Folders of routines: grouping, ordering and moving, as pure functions that
 * return the local writes. Positions count within a folder (and among
 * folders); a routine whose folder is gone (deleted on another phone) shows
 * outside any folder. Deleting a folder keeps its routines, outside any
 * folder, as the server does.
 */

export interface RoutineGroup {
  /** Null: the routines in no folder. */
  folder: RoutineFolderRow | null;
  routines: RoutineRow[];
}

const up = (
  table: 'fit_routines' | 'fit_routine_folders',
  row: RoutineRow | RoutineFolderRow,
): LocalWrite => ({
  table,
  op: 'upsert',
  row: { ...row },
});

/** The folder a routine shows in: its own, unless that folder is gone. */
const homeOf = (r: RoutineRow, folders: ReadonlySet<string>) =>
  r.folder_id !== null && folders.has(r.folder_id) ? r.folder_id : null;

/** Folders in order, each with its routines in order, then the routines in no folder (when there are any). */
export function groupRoutines(
  folders: readonly RoutineFolderRow[],
  routines: readonly RoutineRow[],
): RoutineGroup[] {
  const ids = new Set(folders.map((f) => f.id));
  const sorted = byPosition(routines);
  const groups: RoutineGroup[] = byPosition(folders).map((f) => ({
    folder: f,
    routines: sorted.filter((r) => homeOf(r, ids) === f.id),
  }));
  const loose = sorted.filter((r) => homeOf(r, ids) === null);
  if (loose.length > 0 || groups.length === 0) groups.push({ folder: null, routines: loose });
  return groups;
}

/** Positions 0, 1, 2… in the given order: writes for the rows that move. */
function place<T extends RoutineRow | RoutineFolderRow>(
  table: 'fit_routines' | 'fit_routine_folders',
  rows: readonly T[],
): LocalWrite[] {
  const out: LocalWrite[] = [];
  rows.forEach((r, i) => {
    if (r.position !== i) out.push(up(table, { ...r, position: i }));
  });
  return out;
}

/** The routines sharing a routine's folder, in order. */
function siblings(
  folders: readonly RoutineFolderRow[],
  routines: readonly RoutineRow[],
  folderId: string | null,
) {
  const ids = new Set(folders.map((f) => f.id));
  return byPosition(routines.filter((r) => homeOf(r, ids) === folderId));
}

/** Moves a routine one place up (-1) or down (+1) within its folder. */
export function moveRoutine(
  folders: readonly RoutineFolderRow[],
  routines: readonly RoutineRow[],
  id: string,
  by: -1 | 1,
): LocalWrite[] {
  const r = routines.find((x) => x.id === id);
  if (!r) return [];
  const order = siblings(folders, routines, homeOf(r, new Set(folders.map((f) => f.id))));
  const i = order.findIndex((x) => x.id === id);
  const j = i + by;
  if (j < 0 || j >= order.length) return [];
  [order[i], order[j]] = [order[j]!, order[i]!];
  return place('fit_routines', order);
}

/** The position a routine added to a folder gets: after the last one there. */
export function nextRoutinePosition(
  folders: readonly RoutineFolderRow[],
  routines: readonly RoutineRow[],
  folderId: string | null,
): number {
  return siblings(folders, routines, folderId).reduce((n, r) => Math.max(n, r.position + 1), 0);
}

/** Puts a routine at the end of another folder (null: no folder). */
export function moveToFolder(
  folders: readonly RoutineFolderRow[],
  routines: readonly RoutineRow[],
  id: string,
  folderId: string | null,
): LocalWrite[] {
  const r = routines.find((x) => x.id === id);
  if (!r || (folderId !== null && !folders.some((f) => f.id === folderId))) return [];
  if (homeOf(r, new Set(folders.map((f) => f.id))) === folderId) return [];
  const position = nextRoutinePosition(folders, routines, folderId);
  return [up('fit_routines', { ...r, folder_id: folderId, position })];
}

export function moveFolder(folders: readonly RoutineFolderRow[], id: string, by: -1 | 1): LocalWrite[] {
  const order = byPosition(folders);
  const i = order.findIndex((f) => f.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return [];
  [order[i], order[j]] = [order[j]!, order[i]!];
  return place('fit_routine_folders', order);
}

export const MAX_TITLE = 200;

/** A folder at the end (nothing for a blank title). */
export function newFolder(folders: readonly RoutineFolderRow[], id: string, title: string): LocalWrite[] {
  const t = title.trim().slice(0, MAX_TITLE);
  if (!t) return [];
  const position = folders.reduce((n, f) => Math.max(n, f.position + 1), 0);
  return [up('fit_routine_folders', { id, title: t, position })];
}

export function renameFolder(folders: readonly RoutineFolderRow[], id: string, title: string): LocalWrite[] {
  const f = folders.find((x) => x.id === id);
  const t = title.trim().slice(0, MAX_TITLE);
  if (!f || !t || t === f.title) return [];
  return [up('fit_routine_folders', { ...f, title: t })];
}

/** Deletes a folder; its routines stay, after the routines in no folder. */
export function deleteFolder(
  folders: readonly RoutineFolderRow[],
  routines: readonly RoutineRow[],
  id: string,
): LocalWrite[] {
  if (!folders.some((f) => f.id === id)) return [];
  let position = nextRoutinePosition(folders, routines, null);
  const moved = byPosition(routines.filter((r) => r.folder_id === id)).map((r) =>
    up('fit_routines', { ...r, folder_id: null, position: position++ }),
  );
  return [{ table: 'fit_routine_folders', op: 'delete', id }, ...moved];
}
