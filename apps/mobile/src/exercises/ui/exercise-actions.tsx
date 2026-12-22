import { HeaderActions } from '@macrotracker/native-ui';
import { filterMenu, filterNames } from '../list';
import type { ExerciseActionsProps } from './exercise-actions.types';

/** The exercise lists' toolbar: Filter, then the screen's own buttons (iOS: `exercise-actions.ios.tsx`). */
export function ExerciseActions({ filter, onFilter, archived = false, actions = [] }: ExerciseActionsProps) {
  return (
    <HeaderActions
      actions={[
        {
          icon: 'filter',
          label: filterNames(filter).length ? 'Filter, on' : 'Filter',
          menu: filterMenu(filter, onFilter, { archived }),
        },
        ...actions,
      ]}
    />
  );
}
