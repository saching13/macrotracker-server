import { TimeChart } from '@macrotracker/native-ui';
import { fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));

type Props = Parameters<typeof TimeChart>[0];
const show = (p: Partial<Props>) =>
  render(
    <TimeChart
      line={[]}
      label="Weight trend"
      width={308}
      height={100}
      dateText={(d) => d.slice(5)}
      valueText={({ line, dot }) => `${line ?? 'no trend'} / ${dot ?? 'no weigh-in'}`}
      {...p}
    />,
  );
const hidden = { includeHiddenElements: true };
const chart = () => screen.getByLabelText(/^Weight trend\./);
const readout = () => screen.getByTestId('time-selected', hidden);
/** Where the line's points are, from the path it's drawn as ("M6,94 268,50 …"). */
const xs = () =>
  [...String(screen.getByTestId('time-line', hidden).props.d).matchAll(/(-?[\d.]+)[ ,]-?[\d.]+/g)].map((m) =>
    Number(m[1]),
  );
const touch = (locationX: number) =>
  fireEvent.press(screen.getByTestId('time-chart'), { nativeEvent: { locationX } });

// Ten days apart, then one: across a month's end and a clock change (Mar 8).
const line = [
  { date: '2026-02-26', value: 81 },
  { date: '2026-03-08', value: 80 },
  { date: '2026-03-09', value: 79 },
];

it('spaces points by date, not by entry', async () => {
  await show({ line });
  expect(xs()).toHaveLength(3);
  const [a, b, c] = xs() as [number, number, number];
  expect((b - a) / (c - b)).toBeCloseTo(10);
});

it('puts entries in order of date', async () => {
  await show({ line: [...line].reverse() });
  expect(xs()).toHaveLength(3);
  expect(xs()).toEqual([...xs()].sort((a, b) => a - b));
  expect(readout()).toHaveTextContent('03-09 · 79 / no weigh-in');
});

it.each<[string, Partial<Props>]>([
  ['no points', {}],
  ['one point', { line: line.slice(0, 1) }],
  ['one dot', { dots: line.slice(0, 1) }],
  ['equal values', { line: line.map((p) => ({ ...p, value: 80 })) }],
])('draws %s without NaN', async (_, p) => {
  await show(p);
  // JSON would turn a number that's NaN into null.
  const drawn = JSON.stringify(screen.toJSON(), (_key, v: unknown) =>
    typeof v === 'number' ? String(v) : v,
  );
  expect(drawn).not.toMatch(/NaN|Infinity/);
});

it('says there’s no data, with nothing to adjust', async () => {
  await show({});
  expect(screen.getByLabelText('Weight trend. No data')).toBeTruthy();
  expect(screen.queryByRole('adjustable')).toBeNull();
});

it('reads out the newest at first, and then the date nearest a touch', async () => {
  await show({ line, dots: [{ date: '2026-03-01', value: 81.4 }] });
  expect(chart().props.accessibilityLabel).toBe('Weight trend. 03-09: 79 / no weigh-in');
  expect(readout()).toHaveTextContent('03-09 · 79 / no weigh-in');
  await touch(0);
  expect(readout()).toHaveTextContent('02-26 · 81 / no weigh-in');
  // A weigh-in on a day the line has no point.
  await touch(90);
  expect(readout()).toHaveTextContent('03-01 · no trend / 81.4');
});

it('follows a sideways drag, past its edge too, and leaves a vertical one to the page', async () => {
  await show({ line });
  const at = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY, locationX: pageX } });
  const p = chart().props;
  expect(p.onStartShouldSetResponderCapture(at(150, 50))).toBe(false);
  expect(p.onMoveShouldSetResponder(at(152, 50))).toBe(false);
  expect(p.onMoveShouldSetResponder(at(158, 80))).toBe(false);
  expect(p.onMoveShouldSetResponder(at(130, 55))).toBe(true);
  // Once it follows the finger, the page doesn't scroll and can't take over.
  expect(p.onResponderTerminationRequest()).toBe(false);
  await fireEvent(chart(), 'responderMove', at(-40, 50));
  expect(readout()).toHaveTextContent('02-26 · 81 / no weigh-in');
});

it('is one element for screen readers, which can step through its dates', async () => {
  await show({ line });
  const step = (actionName: string) =>
    fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', { nativeEvent: { actionName } });
  expect(chart().props.accessible).toBe(true);
  await step('increment');
  expect(readout()).toHaveTextContent(/^03-09/);
  await step('decrement');
  expect(chart().props.accessibilityValue).toEqual({ text: '03-08: 80 / no weigh-in' });
});

it('goes back to the newest when the date read out is gone', async () => {
  await show({ line });
  await touch(0);
  await screen.rerender(
    <TimeChart line={line.slice(1)} label="Weight trend" dateText={(d) => d} valueText={() => 'x'} />,
  );
  expect(readout()).toHaveTextContent('2026-03-09 · x');
});
