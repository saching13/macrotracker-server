import { AppButton, Menu, PickerRow, Segmented, confirm } from '@macrotracker/native-ui';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, Platform, StyleSheet, Text } from 'react-native';

afterEach(() => jest.restoreAllMocks());

// Testing Library only matches `checked` on checkboxes, radios and switches.
const checkedItems = () =>
  screen
    .getAllByRole('menuitem')
    .filter((i) => i.props.accessibilityState.checked)
    .map((i) => i.props.accessibilityLabel);

const units = [
  { value: 'kg', label: 'kg' },
  { value: 'lb', label: 'lb' },
] as const;

it('PickerRow checks the current choice and reports a new one', async () => {
  const onChange = jest.fn();
  await render(<PickerRow title="Weight" value="kg" choices={units} onChange={onChange} />);
  expect(screen.getByLabelText('Weight: kg')).toBeTruthy();
  expect(checkedItems()).toEqual(['kg']);
  await fireEvent.press(screen.getByRole('menuitem', { name: 'lb' }));
  expect(onChange).toHaveBeenCalledWith('lb');
});

it('PickerRow shows a stored value that isn’t a choice, and checks nothing', async () => {
  await render(
    <PickerRow title="Round" value={null} valueLabel="1.25 kg" choices={units} onChange={() => {}} />,
  );
  expect(screen.getByLabelText('Round: 1.25 kg')).toBeTruthy();
  expect(checkedItems()).toEqual([]);
  expect(screen.getAllByRole('menuitem')).toHaveLength(2);
});

it('Menu runs only the pressed item, and not a disabled one', async () => {
  const [up, down, remove] = [jest.fn(), jest.fn(), jest.fn()];
  await render(
    <Menu
      accessibilityLabel="Bench Press options"
      items={[
        { key: 'up', title: 'Move Up', disabled: true, onPress: up },
        { key: 'down', title: 'Move Down', onPress: down },
        { key: 'remove', title: 'Remove', icon: 'trash', destructive: true, section: 1, onPress: remove },
      ]}
    >
      <Text>…</Text>
    </Menu>,
  );
  expect(screen.getByLabelText('Bench Press options')).toBeTruthy();
  await fireEvent.press(screen.getByRole('menuitem', { name: 'Move Up' }));
  await fireEvent.press(screen.getByRole('menuitem', { name: 'Remove' }));
  expect([up, down, remove].map((f) => f.mock.calls.length)).toEqual([0, 0, 1]);
});

describe('Menu on Android, which closes after an item is picked', () => {
  let focus: (() => void) | undefined;
  const remove = jest.fn();
  const pick = async (onPress: () => void) => {
    await render(
      <Menu accessibilityLabel="Add" items={[{ key: 'weight', title: 'Log Weight', onPress }]}>
        <Text>+</Text>
      </Menu>,
    );
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Log Weight' }));
  };

  beforeEach(() => {
    jest.useFakeTimers();
    remove.mockClear();
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, listener) => {
      if ((type as string) === 'focus') focus = listener as unknown as () => void;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => jest.useRealTimers());

  it('runs the item once the app has the focus back, and only once', async () => {
    const onPress = jest.fn();
    await pick(onPress);
    expect(onPress).not.toHaveBeenCalled();
    await act(() => focus?.());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalled();
    await act(() => jest.advanceTimersByTime(5000));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('runs it anyway when Android never says so', async () => {
    const onPress = jest.fn();
    await pick(onPress);
    await act(() => jest.advanceTimersByTime(500));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

it('Segmented reports the value, not the label', async () => {
  const onChange = jest.fn();
  await render(
    <Segmented
      name="Range"
      options={[
        { value: '30d', label: '30 Days' },
        { value: '1y', label: 'Year' },
      ]}
      value="30d"
      onChange={onChange}
    />,
  );
  expect(screen.getByRole('tab', { name: '30 Days' })).toBeSelected();
  await fireEvent.press(screen.getByRole('tab', { name: 'Year' }));
  expect(onChange).toHaveBeenCalledWith('1y');
});

it('a disabled button does nothing', async () => {
  const onPress = jest.fn();
  await render(<AppButton title="Save" onPress={onPress} disabled />);
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(onPress).not.toHaveBeenCalled();
});

it('confirm resolves false when dismissed or canceled, true for its action', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  alert.mockImplementation((_t, _m, _b, o) => o?.onDismiss?.());
  await expect(confirm({ title: 'Sign Out?', action: 'Sign Out' })).resolves.toBe(false);
  alert.mockImplementation((_t, _m, b) => b?.find((x) => x.style === 'cancel')?.onPress?.());
  await expect(confirm({ title: 'Sign Out?', action: 'Sign Out' })).resolves.toBe(false);
  alert.mockImplementation((_t, _m, b) => b?.find((x) => x.text === 'Sign Out')?.onPress?.());
  await expect(confirm({ title: 'Sign Out?', action: 'Sign Out', destructive: true })).resolves.toBe(true);
  expect(alert.mock.calls.at(-1)![2]!.map((b) => b.style)).toEqual(['cancel', 'destructive']);
});

it('PickerRow is as wide as its row on Android, whose menu sizes itself to its content', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await render(<PickerRow testID="unit" title="Weight" value="kg" choices={units} onChange={() => {}} />);
  await fireEvent(screen.getByTestId('unit-row'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 343, height: 44 } },
  });
  expect(StyleSheet.flatten(screen.getByTestId('unit').props.style).width).toBe(343);
});
