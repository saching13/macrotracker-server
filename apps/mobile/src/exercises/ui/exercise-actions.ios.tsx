import { type MenuItem, sfSymbol, useAppTheme } from '@macrotracker/native-ui';
import { Stack } from 'expo-router';
import { filterMenu, filterNames } from '../list';
import type { ExerciseActionsProps } from './exercise-actions.types';

const { Toolbar } = Stack;

// Called, not rendered: the toolbar only takes its own parts as children.
const action = (i: MenuItem) => (
  <Toolbar.MenuAction
    key={i.key}
    icon={i.icon ? sfSymbol(i.icon) : undefined}
    isOn={i.checked}
    onPress={i.onPress}
  >
    {i.title}
  </Toolbar.MenuAction>
);

/**
 * The exercise lists' toolbar: Filter, then the screen's own buttons. The
 * kit's `HeaderActions` has no menus within a menu on iOS, and no icon for a
 * filter that's on. Once it does, `exercise-actions.tsx` does for both.
 */
export function ExerciseActions({ filter, onFilter, archived = false, actions = [] }: ExerciseActionsProps) {
  const { hex } = useAppTheme();
  const on = filterNames(filter).length > 0;
  return (
    <Toolbar placement="right">
      <Toolbar.Menu
        icon={on ? 'line.3.horizontal.decrease.circle.fill' : sfSymbol('filter')}
        accessibilityLabel={on ? 'Filter, on' : 'Filter'}
        tintColor={on ? hex.tint : undefined}
      >
        {filterMenu(filter, onFilter, { archived }).map((i) =>
          i.submenu ? (
            <Toolbar.Menu key={i.key} title={i.title}>
              {i.submenu.map(action)}
            </Toolbar.Menu>
          ) : (
            action(i)
          ),
        )}
      </Toolbar.Menu>
      {actions.map((a) => (
        <Toolbar.Button
          key={a.label}
          icon={a.icon ? sfSymbol(a.icon) : undefined}
          accessibilityLabel={a.label}
          onPress={a.onPress}
        >
          {a.icon ? undefined : a.label}
        </Toolbar.Button>
      ))}
    </Toolbar>
  );
}
