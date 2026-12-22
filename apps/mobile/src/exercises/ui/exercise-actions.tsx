import { type HeaderAction, HeaderActions } from '@macrotracker/native-ui';
import { type ExerciseFilter, filterMenu, filterNames } from '../list';

interface ExerciseActionsProps {
  filter: ExerciseFilter;
  onFilter: (patch: Partial<ExerciseFilter>) => void;
  /** Whether the menu offers Archived. */
  archived?: boolean;
  /** After Filter: icon buttons. */
  actions?: readonly HeaderAction[];
}

/** The exercise lists' toolbar: Filter, then the screen's own buttons. */
export function ExerciseActions({ filter, onFilter, archived = false, actions = [] }: ExerciseActionsProps) {
  const on = filterNames(filter).length > 0;
  return (
    <HeaderActions
      actions={[
        {
          icon: on ? 'filterOn' : 'filter',
          active: on,
          label: on ? 'Filter, on' : 'Filter',
          menu: filterMenu(filter, onFilter, { archived }),
        },
        ...actions,
      ]}
    />
  );
}
