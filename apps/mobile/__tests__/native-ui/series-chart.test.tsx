import { type ChartSeries, SeriesChart } from '@macrotracker/native-ui';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Dimensions } from 'react-native';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));

type Props = Parameters<typeof SeriesChart>[0];
const text = (values: readonly (number | null)[]) => (i: number) => String(values[i] ?? 'none');
const one = (key: string, kind: ChartSeries['kind'], values: readonly (number | null)[]): ChartSeries => ({
  key,
  label: key,
  kind,
  values,
  text: text(values),
});

const slots = ['mon', 'tue', 'wed', 'thu'];
const series = [
  one('Bars', 'bars', [100, null, 300, 200]),
  one('Line', 'line', [250, 260, null, 240]),
  one('Goal', 'steps', [200, 200, 220, 220]),
];
const chart = (p: Partial<Props> = {}) => (
  <SeriesChart
    label="Energy"
    slots={slots}
    slotText={(i) => `Day ${slots[i]}`}
    series={series}
    width={400}
    height={100}
    {...p}
  />
);
const hidden = { includeHiddenElements: true };
const path = (key: string) => String(screen.getByTestId(`series-${key}`, hidden).props.d);
const moves = (key: string) => path(key).match(/M/g)?.length ?? 0;
const whole = () => screen.getByLabelText(/^Energy\./);
const readout = () => screen.getByTestId('series-selected', hidden);
const touch = (locationX: number) =>
  fireEvent.press(screen.getByTestId('series-plot'), { nativeEvent: { locationX } });

it('draws each series as one shape, with gaps where there’s no value', async () => {
  await render(chart());
  expect(moves('Bars')).toBe(3);
  // Broken in two: before and after the slot without one.
  expect(moves('Line')).toBe(2);
  // Level, in a piece for each run of equal values.
  expect(moves('Goal')).toBe(2);
  expect(screen.getByTestId('series-Goal', hidden).props.strokeDasharray).toBeTruthy();
});

it('says each series’ value for the newest slot, then for the one touched', async () => {
  await render(chart());
  expect(whole().props.accessibilityLabel).toBe('Energy. Day thu: Bars 200, Line 240, Goal 220');
  expect(readout()).toHaveTextContent('Day thu');
  await touch(150);
  expect(readout()).toHaveTextContent('Day tue');
  expect(within(screen.getByTestId('series-value-Bars', hidden)).getByText('none', hidden)).toBeTruthy();
  expect(whole().props.accessibilityValue).toEqual({ text: 'Day tue: Bars none, Line 260, Goal 200' });
  // Past either edge is the slot at it.
  await touch(-20);
  expect(readout()).toHaveTextContent('Day mon');
  await touch(900);
  expect(readout()).toHaveTextContent('Day thu');
});

it('starts at the slot it’s told, and goes back there when the picked one is gone', async () => {
  await render(chart({ initialSlot: 2 }));
  expect(readout()).toHaveTextContent('Day wed');
  await touch(0);
  expect(readout()).toHaveTextContent('Day mon');
  const rest = slots.slice(1);
  await screen.rerender(chart({ slots: rest, slotText: (i) => `Day ${rest[i]}`, initialSlot: 1 }));
  expect(readout()).toHaveTextContent('Day wed');
});

it('is one element for screen readers, stepping slot by slot', async () => {
  await render(chart());
  const step = (actionName: string) =>
    fireEvent(screen.getByRole('adjustable'), 'accessibilityAction', { nativeEvent: { actionName } });
  await step('increment');
  expect(readout()).toHaveTextContent('Day thu');
  await step('decrement');
  await step('decrement');
  expect(whole().props.accessibilityValue.text).toMatch(/^Day tue: /);
  expect(whole().props.accessible).toBe(true);
});

it('follows a sideways drag and leaves a vertical one to the page', async () => {
  await render(chart());
  const at = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY, locationX: pageX } });
  const p = whole().props;
  p.onStartShouldSetResponderCapture(at(150, 50));
  expect(p.onMoveShouldSetResponder(at(158, 80))).toBe(false);
  expect(p.onMoveShouldSetResponder(at(130, 55))).toBe(true);
  await fireEvent(whole(), 'responderMove', at(10, 50));
  expect(readout()).toHaveTextContent('Day mon');
});

it('has a scale of round numbers, from 0 with bars and around the values without', async () => {
  const axis = { text: (v: number) => `${v} u` };
  const { rerender } = await render(chart({ axis }));
  const ticks = () => screen.getAllByText(/^[\d.]+ u$/, hidden).map((t) => String(t.props.children));
  expect(ticks()).toEqual(['0 u', '100 u', '200 u', '300 u']);
  const near = one('Kg', 'line', [80.1, 80.4, 80.2, 80.6]);
  await rerender(chart({ axis: { ...axis, minStep: 0.5 }, series: [near] }));
  expect(ticks()).toEqual(['80.5 u']);
});

it.each<[string, Partial<Props>]>([
  ['no slots', { slots: [], series: [one('A', 'bars', [])] }],
  ['no values', { series: [one('A', 'line', [null, null, null, null])] }],
  ['one slot', { slots: ['mon'], series: [one('A', 'line', [5]), one('B', 'dots', [5])] }],
  ['zeros', { series: [one('A', 'bars', [0, 0, 0, 0])] }],
])('draws %s without NaN', async (_, p) => {
  await render(chart({ axis: { text: String }, ...p }));
  const drawn = JSON.stringify(screen.toJSON(), (_key, v: unknown) =>
    typeof v === 'number' ? String(v) : v,
  );
  expect(drawn).not.toMatch(/NaN|Infinity/);
});

it('without a slot says there’s no data, with nothing to adjust', async () => {
  await render(chart({ slots: [], series: [] }));
  expect(screen.getByLabelText('Energy. No data')).toBeTruthy();
  expect(screen.queryByRole('adjustable')).toBeNull();
});

it('stays a few shapes however many slots there are', async () => {
  const many = Array.from({ length: 1100 }, (_, i) => String(i));
  const values = many.map((_, i) => 80 + (i % 7));
  await render(
    chart({
      slots: many,
      slotText: String,
      series: [one('A', 'line', values), one('B', 'dots', values)],
    }),
  );
  expect(JSON.stringify(screen.toJSON()).match(/"type":"RNSVG/g)!.length).toBeLessThan(30);
});

it('puts the values under each other at large text', async () => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
  await render(chart());
  expect(screen.getByTestId('series-values', hidden)).toHaveStyle({ flexDirection: 'column' });
});
