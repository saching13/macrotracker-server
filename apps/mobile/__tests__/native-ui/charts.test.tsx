import { BarChart, HBar, LineChart, MenuRow, SearchField } from '@macrotracker/native-ui';
import { fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));

describe('BarChart', () => {
  const bars = [
    { key: 'a', label: 'Nov 23', value: 1, text: '1 h' },
    { key: 'b', label: 'Nov 30', value: 2, text: '2 h' },
    { key: 'c', label: 'Dec 7', value: 0, text: '0 min' },
  ];

  it('scales bars to the tallest, reads out the newest, and a tap picks another', async () => {
    await render(<BarChart bars={bars} width={300} height={100} label="Duration per week" />);
    const height = (key: string) =>
      Number(screen.getByTestId(`bar-${key}`, { includeHiddenElements: true }).props.height);
    expect(height('b')).toBeCloseTo(96);
    expect(height('a')).toBeCloseTo(48);
    expect(height('c')).toBe(0);
    expect(screen.getByTestId('bar-selected')).toHaveTextContent('Dec 7 · 0 min');
    // The axis labels are for the eye; screen readers get each bar's own label.
    expect(screen.getByText('Nov 23', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('Dec 7', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Nov 30: 2 h'));
    expect(screen.getByTestId('bar-selected')).toHaveTextContent('Nov 30 · 2 h');
    expect(screen.getByLabelText('Duration per week. Nov 30: 2 h')).toBeTruthy();
  });

  it('makes every bar its own labeled button for screen readers', async () => {
    await render(<BarChart bars={bars} width={300} height={100} label="Duration per week" />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.props.accessibilityLabel)).toEqual([
      'Nov 23: 1 h',
      'Nov 30: 2 h',
      'Dec 7: 0 min',
    ]);
    expect(screen.getByLabelText('Dec 7: 0 min').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByLabelText('Nov 23: 1 h').props.accessibilityState).toMatchObject({ selected: false });
  });

  const drawn = (id: string) => screen.queryByTestId(id, { includeHiddenElements: true });

  it('draws a target across its bar, inside the chart when it’s above them all', async () => {
    const withTarget = bars.map((b) => (b.key === 'b' ? { ...b, target: 4 } : b));
    await render(<BarChart bars={withTarget} width={300} height={100} label="Duration per week" />);
    const line = drawn('bar-target-b')!.props;
    expect(Number(line.y1)).toBeCloseTo(4);
    expect(line.y2).toBe(line.y1);
    expect(Number(line.x1)).toBeGreaterThanOrEqual(100);
    expect(Number(line.x2)).toBeLessThanOrEqual(200);
    // The bars share the target's scale.
    expect(Number(drawn('bar-b')!.props.height)).toBeCloseTo(48);
    expect(drawn('bar-target-a')).toBeNull();
  });

  it('starts with the bar it’s given, or the newest when there’s no such bar', async () => {
    await render(<BarChart bars={bars} initialKey="a" width={300} label="Duration per week" />);
    expect(screen.getByTestId('bar-selected')).toHaveTextContent('Nov 23 · 1 h');
    await fireEvent.press(screen.getByLabelText('Nov 30: 2 h'));
    expect(screen.getByTestId('bar-selected')).toHaveTextContent('Nov 30 · 2 h');
    await screen.unmount();
    await render(<BarChart bars={bars} initialKey="z" width={300} label="Duration per week" />);
    expect(screen.getByTestId('bar-selected')).toHaveTextContent('Dec 7 · 0 min');
  });

  it('can leave out the line above, and keeps its name for screen readers', async () => {
    await render(<BarChart bars={bars} showSelected={false} width={300} label="Duration per week" />);
    expect(drawn('bar-selected')).toBeNull();
    expect(screen.getByLabelText('Duration per week. Dec 7: 0 min')).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('draws nothing to scale with no data', async () => {
    await render(<BarChart bars={[]} width={300} label="Reps per week" />);
    expect(screen.getByLabelText('Reps per week. No data')).toBeTruthy();
  });
});

describe('LineChart', () => {
  it('draws a line and marks the last point at the top for a rising series', async () => {
    await render(
      <LineChart
        width={100}
        height={50}
        points={[
          { key: '1', value: 80 },
          { key: '2', value: 85 },
          { key: '3', value: 90 },
        ]}
      />,
    );
    const last = screen.getByTestId('line-last', { includeHiddenElements: true });
    expect(Number(last.props.cx)).toBeCloseTo(96);
    expect(Number(last.props.cy)).toBeCloseTo(4);
  });
});

it('HBar fills its share', async () => {
  await render(<HBar label="Chest" fraction={0.4} previous={0.2} text="40% (was 20%)" />);
  expect(screen.getByLabelText('Chest: 40% (was 20%)')).toBeTruthy();
  expect(screen.getAllByTestId('hbar-fill')[0]).toHaveStyle({ width: '40%' });
});

it('the search field reports what’s typed', async () => {
  const onChange = jest.fn();
  await render(<SearchField placeholder="Search Exercises" onChange={onChange} />);
  await fireEvent.changeText(screen.getByLabelText('Search Exercises'), 'bench');
  expect(onChange).toHaveBeenCalledWith('bench');
});

it('a menu row reads its value and runs its items', async () => {
  const pick = jest.fn();
  await render(
    <MenuRow title="Day 1" value="Push" items={[{ key: 'r', title: 'Remove Day', onPress: pick }]} />,
  );
  expect(screen.getByLabelText('Day 1: Push')).toBeTruthy();
  await fireEvent.press(screen.getByRole('menuitem', { name: 'Remove Day' }));
  expect(pick).toHaveBeenCalled();
});
