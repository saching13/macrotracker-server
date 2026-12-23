import { act, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus, Text } from 'react-native';
import { DiaryDateProvider, useDiaryDate, type DiaryDate } from '../../src/log/diary-date';
import { useHour, useToday } from '../../src/ui/today';

let onState: ((s: AppStateStatus) => void) | null = null;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 1, 23, 58, 0) });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
    onState = fn;
    return { remove: () => (onState = null) } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const Today = () => <Text testID="today">{useToday()}</Text>;
const today = () => screen.getByTestId('today').props.children as string;

it('moves to the next day at midnight', async () => {
  await render(<Today />);
  expect(today()).toBe('2026-12-01');
  await act(async () => jest.advanceTimersByTime(119_000));
  expect(today()).toBe('2026-12-01');
  await act(async () => jest.advanceTimersByTime(1_200));
  expect(today()).toBe('2026-12-02');
});

it('follows a changed clock or time zone within a minute, and at once when the app comes back', async () => {
  const set = jest.spyOn(global, 'setTimeout');
  const clear = jest.spyOn(global, 'clearTimeout');
  const app = await render(<Today />);
  jest.setSystemTime(new Date(2026, 11, 5, 9));
  await act(async () => jest.advanceTimersByTime(60_000));
  expect(today()).toBe('2026-12-05');
  jest.setSystemTime(new Date(2026, 11, 9, 9));
  await act(async () => onState?.('active'));
  expect(today()).toBe('2026-12-09');
  await app.unmount();
  expect(onState).toBeNull();
  expect(clear).toHaveBeenLastCalledWith(set.mock.results.at(-1)!.value);
});

it('gives the hour, and moves on with the clock', async () => {
  const Hour = () => <Text testID="hour">{String(useHour())}</Text>;
  await render(<Hour />);
  const hour = () => screen.getByTestId('hour').props.children as string;
  expect(hour()).toBe('23');
  await act(async () => jest.advanceTimersByTime(120_100));
  expect(hour()).toBe('0');
  jest.setSystemTime(new Date(2026, 11, 2, 9, 59, 30));
  await act(async () => onState?.('active'));
  expect(hour()).toBe('9');
  await act(async () => jest.advanceTimersByTime(30_100));
  expect(hour()).toBe('10');
});

describe('the Diary’s day', () => {
  let day: DiaryDate;
  const Probe = () => {
    day = useDiaryDate();
    return null;
  };
  beforeEach(() => render(<DiaryDateProvider children={<Probe />} />));

  it('follows midnight while it’s today, and stays on a chosen day', async () => {
    expect(day).toMatchObject({ date: '2026-12-01', isToday: true });
    await act(async () => jest.advanceTimersByTime(180_000));
    expect(day).toMatchObject({ date: '2026-12-02', isToday: true });
    await act(async () => day.setDate('2026-12-01'));
    expect(day).toMatchObject({ date: '2026-12-01', isToday: false });
    await act(async () => day.goToToday());
    expect(day.date).toBe('2026-12-02');
  });

  it('gives Log Food the chosen day, and for today a day only with a time', async () => {
    expect(day.logParams()).toEqual({});
    // 8 AM belongs to the day it was chosen on, also when it's logged past midnight.
    expect(day.logParams('08:00')).toEqual({ date: '2026-12-01', time: '08:00' });
    await act(async () => day.setDate('2026-11-30'));
    expect(day.logParams('08:00')).toEqual({ date: '2026-11-30', time: '08:00' });
    // Choosing today by its date follows midnight again.
    await act(async () => day.setDate('2026-12-01'));
    expect(day.logParams()).toEqual({});
  });
});
