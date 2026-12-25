import type * as NativeUi from '@macrotracker/native-ui';
import { type renderRouter, screen } from 'expo-router/testing-library';
import { Fragment } from 'react';
import { Pressable, TextInput } from 'react-native';

/*
 * The kit for tests of whole screens. The system draws the navigation bar's
 * buttons, menus and search field, out of a test's reach, so they're plain here,
 * the menus always open:
 *
 *   jest.mock('@macrotracker/native-ui', () => jest.requireActual('../../test/kit').kit);
 */

const real = jest.requireActual<typeof NativeUi>('@macrotracker/native-ui');

const leaves = (i: NativeUi.MenuItem): readonly NativeUi.MenuItem[] => i.submenu?.flatMap(leaves) ?? [i];

export const kit: typeof NativeUi = {
  ...real,
  HeaderActions: ({ actions }) => (
    <>
      {actions.map((a) => (
        <Fragment key={a.label}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={a.label}
            accessibilityState={{ disabled: a.disabled ?? false }}
            disabled={a.disabled}
            onPress={a.onPress}
          />
          {(a.menu ?? []).flatMap(leaves).map((i) => (
            <Pressable
              key={i.key}
              accessibilityRole="menuitem"
              accessibilityLabel={i.title}
              disabled={i.disabled}
              onPress={i.onPress}
            />
          ))}
        </Fragment>
      ))}
    </>
  ),
  SearchField: ({ placeholder, onChange }) => (
    <TextInput accessibilityLabel={placeholder} onChangeText={onChange} />
  ),
};

/** Two taps before the screen has drawn again, as a quick double tap is. For inside `act`. */
export function doubleTap(button: { props: Record<string, unknown> }): void {
  const tap = button.props.onClick as (e: object) => void;
  const event = { stopPropagation: () => undefined };
  tap(event);
  tap(event);
}

/** How many screens and sheets are stacked at the top level: one pushed inside a sheet doesn't count. */
export function sheetCount(): number {
  // `renderRouter` adds it to `screen`, but the types don't say so. The outermost state only ever holds
  // the router's own `__root`; the app's stack is inside it.
  const root = (screen as unknown as Awaited<ReturnType<typeof renderRouter>>).getRouterState()!.routes[0]!;
  const stack = root.state?.routes;
  if (!stack) throw new Error('No screens are open yet');
  return stack.length;
}
