import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors } from '@macrotracker/design-tokens';
import { processColor } from 'react-native';
import { BodyMap } from '../../src/stats/ui/body-map';
import { BarChart, FilterChips, HBar, LineChart, Segmented } from '../../src/stats/ui/charts';
import { BodyGraph } from '../../src/stats/ui/parts';
import type { Shade } from '../../src/stats/view';

const light = colors.light;
/** react-native-svg hands its native views processed colors. */
const fillOf = (testID: string) => (screen.getByTestId(testID).props.fill as { payload: unknown }).payload;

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

describe('BodyMap', () => {
  const shades: Shade[] = [
    { muscle: 'chest', intensity: 1, tone: 'load', text: '8 sets' },
    { muscle: 'lats', intensity: 0.5, tone: 'fatigued', text: 'Fatigued, 40%' },
  ];

  it('shades trained muscles by intensity and tone, the rest in the plain fill', async () => {
    await render(<BodyMap side="front" shades={shades} />);
    const chest = screen.getByTestId('front-chest');
    expect(fillOf('front-chest')).toBe(processColor(light.kcal));
    expect(chest.props.fillOpacity).toBe(1);
    expect(fillOf('front-biceps')).toBe(processColor(light.fill));
    // Lats are on the back.
    expect(screen.queryByTestId('front-lats')).toBeNull();
    expect(screen.getByLabelText('Front: Chest 8 sets')).toBeTruthy();
  });

  it('draws the back with recovery tones', async () => {
    await render(<BodyMap side="back" shades={shades} />);
    const lats = screen.getByTestId('back-lats');
    expect(fillOf('back-lats')).toBe(processColor(light.danger));
    expect(lats.props.fillOpacity).toBeCloseTo(0.675);
  });

  it('lists muscles the figures can’t show', async () => {
    await render(
      <BodyGraph
        shades={[{ muscle: 'cardio', intensity: 1, tone: 'load', text: '3 sets' }]}
        empty="Nothing"
      />,
    );
    expect(screen.getByText('Cardio (not on the figure): 3 sets')).toBeTruthy();
  });

  it('always lists muscles off the figure, capping only the drawn ones', async () => {
    const drawn = [
      'chest',
      'shoulders',
      'triceps',
      'biceps',
      'lats',
      'upper_back',
      'quadriceps',
      'hamstrings',
      'glutes',
      'calves',
    ] as const;
    const shades: Shade[] = [
      ...drawn.map((muscle) => ({ muscle, intensity: 1, tone: 'load' as const, text: '5 sets' })),
      { muscle: 'cardio', intensity: 0.2, tone: 'load', text: '1 set' },
      { muscle: 'full_body', intensity: 0.1, tone: 'load', text: '1 set' },
    ];
    await render(<BodyGraph shades={shades} empty="Nothing" />);
    expect(screen.getByText('Hamstrings: 5 sets')).toBeTruthy();
    expect(screen.queryByText('Glutes: 5 sets')).toBeNull();
    expect(screen.getByText('Cardio (not on the figure): 1 set')).toBeTruthy();
    expect(screen.getByText('Full body (not on the figure): 1 set')).toBeTruthy();
    expect(
      screen.getByLabelText(
        /Hamstrings: 5 sets\. Cardio \(not on the figure\): 1 set\. Full body \(not on the figure\): 1 set$/,
      ),
    ).toBeTruthy();
  });

  it('says so when nothing is shaded', async () => {
    await render(<BodyGraph shades={[]} empty="No sets in the last 7 days." />);
    expect(screen.getByText('No sets in the last 7 days.')).toBeTruthy();
  });
});

describe('controls', () => {
  it('Segmented selects an option', async () => {
    const onChange = jest.fn();
    await render(
      <Segmented
        name="Chart"
        options={['duration', 'volume', 'reps'] as const}
        value="duration"
        onChange={onChange}
      />,
    );
    expect(screen.getByLabelText('Chart: Duration').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByLabelText('Chart: Volume'));
    expect(onChange).toHaveBeenCalledWith('volume');
  });

  it('FilterChips pick a value or all', async () => {
    const onChange = jest.fn();
    await render(
      <FilterChips
        name="Muscles"
        values={['chest', 'upper_back'] as const}
        value="chest"
        onChange={onChange}
      />,
    );
    await fireEvent.press(screen.getByLabelText('Muscles: Upper back'));
    expect(onChange).toHaveBeenLastCalledWith('upper_back');
    await fireEvent.press(screen.getByLabelText('Muscles: All muscles'));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('HBar fills its share', async () => {
    await render(<HBar label="Chest" fraction={0.4} previous={0.2} text="40% (was 20%)" />);
    expect(screen.getByLabelText('Chest: 40% (was 20%)')).toBeTruthy();
    expect(screen.getAllByTestId('hbar-fill')[0]).toHaveStyle({ width: '40%' });
  });
});
