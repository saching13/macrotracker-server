import { ProgressBar, SliderRow, Wheels } from '@macrotracker/native-ui';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform } from 'react-native';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));

afterEach(() => jest.restoreAllMocks());

describe('SliderRow', () => {
  const show = async (p: Partial<Parameters<typeof SliderRow>[0]> = {}) => {
    const onChange = jest.fn();
    await render(
      <SliderRow
        testID="pace"
        title="Pace"
        value={0.005}
        valueText="0.4 kg a week"
        min={0}
        max={0.015}
        step={0.0005}
        onChange={onChange}
        {...p}
      />,
    );
    return onChange;
  };
  const slider = () => screen.getByTestId('pace-slider', { includeHiddenElements: true });
  const drag = (to: number) => fireEvent(slider(), 'valueChange', to);
  const adjust = (actionName: string) =>
    fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', { nativeEvent: { actionName } });

  it('is announced by its title and its value in words', async () => {
    await show();
    const row = screen.getByRole('adjustable', { name: 'Pace' });
    expect(row.props.accessibilityValue).toEqual({ text: '0.4 kg a week' });
    expect(screen.getByText('0.4 kg a week')).toBeTruthy();
  });

  it('reports the nearest step, without the system’s rounding noise', async () => {
    const onChange = await show();
    await drag(0.0055000001);
    await drag(0.00712);
    expect(onChange.mock.calls).toEqual([[0.0055], [0.007]]);
  });

  it('counts steps from its least value', async () => {
    const onChange = await show({ min: 0.05, max: 0.95, step: 0.1, value: 0.25 });
    await drag(0.3500000238);
    expect(onChange).toHaveBeenCalledWith(0.35);
  });

  it('ends at the last whole step below a greatest value between two', async () => {
    const onChange = await show({ max: 0.0123 });
    await drag(0.0123);
    expect(onChange).toHaveBeenCalledWith(0.012);
  });

  it('moves a step at a time for screen readers, and stops at its ends', async () => {
    const onChange = await show({ value: 0.015 });
    await adjust('increment');
    expect(onChange).not.toHaveBeenCalled();
    await adjust('decrement');
    expect(onChange).toHaveBeenCalledWith(0.0145);
  });

  it('moves a value between two steps to the next one in that direction', async () => {
    const onChange = await show({ value: 0.00625 });
    await adjust('increment');
    await adjust('decrement');
    expect(onChange.mock.calls).toEqual([[0.0065], [0.006]]);
  });

  it('gives the system a value and a range it can show, and reports nothing by itself', async () => {
    // The system's slider reports a value it had to clamp, and iOS stops the app over a range below a step.
    const onChange = await show({ value: 0.02 });
    expect(slider().props.value).toBe(0.015);
    await screen.unmount();
    await show({ min: 1, max: 1, step: 0.5, value: 1 });
    expect(slider().props).toMatchObject({ minimumValue: 1, maximumValue: 1.5, disabled: true });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Wheels', () => {
  const show = async () => {
    const [feet, inches] = [jest.fn(), jest.fn()];
    const items = (from: number, to: number, unit: string) =>
      Array.from({ length: to - from + 1 }, (_, i) => ({
        value: String(from + i),
        label: `${from + i} ${unit}`,
      }));
    await render(
      <Wheels
        columns={[
          { key: 'ft', label: 'Feet', items: items(4, 6, 'ft'), value: '5', onChange: feet },
          { key: 'in', label: 'Inches', items: items(0, 11, 'in'), value: '7', onChange: inches },
        ]}
      />,
    );
    return { feet, inches };
  };

  it('labels each wheel, shows what’s selected, and reports the string', async () => {
    const { feet, inches } = await show();
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(2);
    const wheel = screen.getByRole('adjustable', { name: 'Inches' });
    expect(wheel.props.accessibilityValue).toEqual({ text: '7 in' });
    expect(within(wheel).getByRole('radio', { name: '7 in' })).toBeChecked();
    await fireEvent.press(within(wheel).getByRole('radio', { name: '10 in' }));
    await fireEvent.press(within(wheel).getByRole('radio', { name: '7 in' }));
    expect(inches.mock.calls).toEqual([['10']]);
    expect(feet).not.toHaveBeenCalled();
  });

  it('turns an item at a time for screen readers', async () => {
    const { feet } = await show();
    const wheel = screen.getByRole('adjustable', { name: 'Feet' });
    for (const actionName of ['increment', 'decrement']) {
      await fireEvent(wheel, 'accessibilityAction', { nativeEvent: { actionName } });
    }
    expect(feet.mock.calls).toEqual([['6'], ['4']]);
  });

  it('leaves Android’s drop-down to screen readers, under its label', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await show();
    expect(screen.queryByRole('adjustable')).toBeNull();
    expect(screen.getByText('Feet')).toBeTruthy();
  });
});

it.each([
  [-1, '0%'],
  [0.25, '25%'],
  [2, '100%'],
  [NaN, '0%'],
])('ProgressBar of %p fills %s, and is only a picture', async (share, width) => {
  await render(<ProgressBar share={share} />);
  expect(screen.queryByTestId('progress-fill')).toBeNull();
  expect(screen.getByTestId('progress-fill', { includeHiddenElements: true })).toHaveStyle({ width });
});
