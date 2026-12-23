import {
  AppTabs,
  ContextMenu,
  HeaderActions,
  Page,
  SwipeRow,
  closeOpenSwipe,
  usePageBottomInset,
  useTextPrompt,
} from '@macrotracker/native-ui';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, Platform, StyleSheet, Text, type View as ViewType } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));
jest.mock('expo-router/native-tabs', () => {
  const { View } = jest.requireActual<{ View: typeof ViewType }>('react-native');
  const pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const Trigger = Object.assign((p: object) => <View {...p} />, { Label: () => null, Icon: () => null });
  return {
    NativeTabs: Object.assign(pass, {
      Trigger,
      BottomAccessory: ({ children }: { children?: ReactNode }) => (
        <View testID="system-accessory">{children}</View>
      ),
    }),
  };
});

afterEach(() => jest.restoreAllMocks());

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 34 },
};

it('a toolbar button can open a menu', async () => {
  const [routine, folder] = [jest.fn(), jest.fn()];
  await render(
    <HeaderActions
      actions={[
        {
          icon: 'add',
          label: 'Add',
          menu: [
            { key: 'r', title: 'New Routine', onPress: routine },
            { key: 'f', title: 'New Folder', disabled: true, onPress: folder },
          ],
        },
      ]}
    />,
  );
  expect(screen.getByLabelText('Add')).toBeTruthy();
  await fireEvent.press(screen.getByRole('menuitem', { name: 'New Routine' }));
  await fireEvent.press(screen.getByRole('menuitem', { name: 'New Folder' }));
  expect(routine).toHaveBeenCalledTimes(1);
  expect(folder).not.toHaveBeenCalled();
});

it('ContextMenu opens on a tap and offers its items to a hold and to screen readers', async () => {
  const [open, edit] = [jest.fn(), jest.fn()];
  await render(
    <ContextMenu
      accessibilityLabel="Push A"
      onPress={open}
      items={[
        { key: 'edit', title: 'Edit', onPress: edit },
        { key: 'up', title: 'Move Up', disabled: true, onPress: () => undefined },
      ]}
    >
      <Text>Push A</Text>
    </ContextMenu>,
  );
  const row = screen.getByRole('button', { name: 'Push A' });
  await fireEvent.press(row);
  expect(open).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('menuitem', { name: 'Edit' }));
  expect(row.props.accessibilityActions).toEqual([{ name: 'edit', label: 'Edit' }]);
  await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'edit' } });
  expect(edit).toHaveBeenCalledTimes(2);
});

describe('useTextPrompt', () => {
  let ask: ReturnType<typeof useTextPrompt>['prompt'];
  function Host() {
    const { prompt, element } = useTextPrompt();
    ask = prompt;
    return element;
  }

  it('asks with the system’s dialog on iOS, and trims', async () => {
    const dialog = jest.spyOn(Alert, 'prompt').mockImplementation(() => undefined);
    await render(<Host />);
    const pressed = (i: number, text?: string) => {
      const buttons = dialog.mock.calls.at(-1)![2] as { onPress: (t?: string) => void }[];
      buttons[i]!.onPress(text);
    };
    const saved = ask({ title: 'New Folder', action: 'Save', initial: 'Arms' });
    expect(dialog.mock.calls[0]![4]).toBe('Arms');
    pressed(1, '  Legs ');
    await expect(saved).resolves.toBe('Legs');
    const blank = ask({ title: 'New Folder', action: 'Save' });
    pressed(1, '   ');
    await expect(blank).resolves.toBeNull();
    const canceled = ask({ title: 'New Folder', action: 'Save' });
    pressed(0);
    await expect(canceled).resolves.toBeNull();
  });

  it('asks with its own dialog on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(<Host />);
    let answer: Promise<string | null>;
    await act(async () => {
      answer = ask({ title: 'Rename Folder', action: 'Save', initial: 'Arms' });
    });
    const field = screen.getByLabelText('Rename Folder');
    expect(field.props.value).toBe('Arms');
    await fireEvent.changeText(field, ' Legs ');
    await fireEvent.press(screen.getByText('Save'));
    await expect(answer!).resolves.toBe('Legs');
    expect(screen.queryByLabelText('Rename Folder')).toBeNull();
  });
});

it('SwipeRow keeps its row and offers the action beside it', async () => {
  const remove = jest.fn();
  await render(
    <SwipeRow action="Delete" accessibilityLabel="Delete set 1" onAction={remove}>
      <Text>100 kg</Text>
    </SwipeRow>,
  );
  expect(screen.getByText('100 kg')).toBeTruthy();
  // Out of sight, a wrapped label would still make the row taller.
  expect(screen.getByText('Delete').props.numberOfLines).toBe(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Delete set 1' }));
  expect(remove).toHaveBeenCalledTimes(1);
});

describe('only one row stays swiped open', () => {
  const swipe = (name: string, x: number) =>
    fireEvent(screen.getByTestId(`swipe-${name}`), 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { x } },
    });
  beforeEach(async () => {
    await render(
      <>
        {['a', 'b'].map((n) => (
          <SwipeRow
            key={n}
            testID={`swipe-${n}`}
            action="Delete"
            accessibilityLabel={`Delete ${n}`}
            onAction={() => undefined}
          >
            <Text>{n}</Text>
          </SwipeRow>
        ))}
      </>,
    );
  });

  it('forgets a row that closed itself', async () => {
    await swipe('a', 88);
    await swipe('a', 0);
    expect(closeOpenSwipe()).toBe(false);
  });

  it('counts a row let go once it’s fully open, which has nothing left to slow down', async () => {
    await fireEvent(screen.getByTestId('swipe-a'), 'scrollEndDrag', {
      nativeEvent: { contentOffset: { x: 88 }, targetContentOffset: { x: 88 } },
    });
    expect(closeOpenSwipe()).toBe(true);
  });

  it('closes the open one when another opens, or the page scrolls', async () => {
    await swipe('a', 88);
    await swipe('b', 88);
    expect(closeOpenSwipe()).toBe(true); // b
    expect(closeOpenSwipe()).toBe(false); // a was closed already
  });
});

it('a tab that opens a screen over the others is disabled, and says it was tapped', async () => {
  const open = jest.fn();
  const icon = { sf: { default: 'house', selected: 'house' }, md: 'home' } as const;
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <AppTabs
        tabs={[
          { ...icon, name: '(home)', title: 'Home', testID: 'tab-home' },
          { ...icon, name: 'add', title: 'Add', testID: 'tab-add', role: 'search', onPress: open },
        ]}
      />
    </SafeAreaProvider>,
  );
  const props = (id: string) => screen.getByTestId(id).props as Record<string, unknown>;
  expect(props('tab-add')).toMatchObject({ role: 'search', disabled: true, accessibilityLabel: 'Add' });
  (props('tab-add').listeners as { tabPress: () => void }).tabPress();
  expect(open).toHaveBeenCalledTimes(1);
  // An ordinary tab is left as the system has it.
  for (const p of ['role', 'disabled', 'listeners', 'accessibilityLabel']) {
    expect(props('tab-home')).not.toHaveProperty(p);
  }
});

describe('the bar above the tabs', () => {
  let inset = -1;
  const Page = () => {
    inset = usePageBottomInset();
    return null;
  };
  const show = (accessory?: ReactNode) =>
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <AppTabs tabs={[]} accessory={accessory} />
        <Page />
      </SafeAreaProvider>,
    );

  it('is the system’s on iOS 26', async () => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue('26.0');
    await show(<Text>Push A</Text>);
    expect(screen.getByTestId('system-accessory')).toBeTruthy();
    expect(screen.queryByTestId('plain-accessory')).toBeNull();
  });

  it.each([
    ['ios', '18.4'],
    ['android', 36],
  ] as const)('is a plain one on %s %s', async (os, version) => {
    jest.replaceProperty(Platform, 'OS', os);
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
    await show(<Text>Push A</Text>);
    expect(screen.getByTestId('plain-accessory')).toBeTruthy();
    expect(screen.queryByTestId('system-accessory')).toBeNull();
    await show();
    expect(inset).toBe(os === 'ios' ? 0 : 34);
  });
});

it('a page makes room for its own keyboard, not one in a sheet over it', async () => {
  const { setFocused } = jest.requireMock<{ setFocused: (on: boolean) => void }>('expo-router');
  const page = (
    <SafeAreaProvider initialMetrics={metrics}>
      <Page>
        <Text>Row</Text>
      </Page>
    </SafeAreaProvider>
  );
  const adjusts = () => {
    let node = screen.getByText('Row').parent;
    while (node && node.props.automaticallyAdjustKeyboardInsets === undefined) node = node.parent;
    // Without this, React Native puts the page's top under the header as the keyboard shows.
    expect(node?.props.scrollToOverflowEnabled).toBe(true);
    return node?.props.automaticallyAdjustKeyboardInsets;
  };
  await render(page);
  expect(adjusts()).toBe(true);
  setFocused(false);
  await screen.unmount();
  await render(page);
  setFocused(true);
  expect(adjusts()).toBe(false);
});

it('a page without a header starts below the status bar on Android; iOS insets it itself', async () => {
  const page = (noHeader: boolean) => (
    <SafeAreaProvider initialMetrics={{ ...metrics, insets: { ...metrics.insets, top: 40 } }}>
      <Page noHeader={noHeader}>
        <Text>Row</Text>
      </Page>
    </SafeAreaProvider>
  );
  const top = () => {
    let node = screen.getByText('Row').parent;
    while (node && !node.props.contentContainerStyle) node = node.parent;
    return StyleSheet.flatten(node!.props.contentContainerStyle).paddingTop as number | undefined;
  };
  await render(page(true));
  expect(top() ?? 16).toBe(16);
  await screen.unmount();
  jest.replaceProperty(Platform, 'OS', 'android');
  await render(page(true));
  expect(top()).toBe(56);
  await screen.rerender(page(false));
  expect(top() ?? 16).toBe(16);
});
