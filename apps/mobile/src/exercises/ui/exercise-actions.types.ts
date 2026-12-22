import type { HeaderAction } from '@macrotracker/native-ui';
import type { ExerciseFilter } from '../list';

export interface ExerciseActionsProps {
  filter: ExerciseFilter;
  onFilter: (patch: Partial<ExerciseFilter>) => void;
  /** Whether the menu offers Archived. */
  archived?: boolean;
  /** After Filter: icon buttons. */
  actions?: readonly HeaderAction[];
}
