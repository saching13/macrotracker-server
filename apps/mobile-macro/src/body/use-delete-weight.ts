import type { plan } from '@macrotracker/shared';
import { useCallback } from 'react';
import { useActions } from '../data/provider';
import { useDeleteWithUndo } from './use-delete-with-undo';

/** Deleting weigh-ins, with Undo. */
export function useDeleteWeight() {
  const { deleteWeight, restoreWeight } = useActions();
  const del = useCallback(({ id }: plan.WeightRow) => deleteWeight(id), [deleteWeight]);
  return useDeleteWithUndo({ noun: 'Weigh-in', del, restore: restoreWeight });
}
