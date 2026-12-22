import { render, screen } from '@testing-library/react-native';
import { colors } from '@macrotracker/design-tokens';
import { processColor } from 'react-native';
import { BodyMap } from '../../src/stats/ui/body-map';
import { BodyGraph } from '../../src/stats/ui/parts';
import type { Shade } from '../../src/stats/view';

const light = colors.light;
/** react-native-svg hands its native views processed colors. */
const fillOf = (testID: string) => (screen.getByTestId(testID).props.fill as { payload: unknown }).payload;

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

  it('shows both figures and nothing under them when something is shaded', async () => {
    await render(<BodyGraph shades={shades} empty="Nothing" />);
    expect(screen.getByLabelText('Front: Chest 8 sets')).toBeTruthy();
    expect(screen.getByLabelText('Back: Lats Fatigued, 40%')).toBeTruthy();
    expect(screen.queryByText('Nothing')).toBeNull();
  });

  it('says so when nothing is shaded', async () => {
    await render(<BodyGraph shades={[]} empty="No sets in the last 7 days." />);
    expect(screen.getByText('No sets in the last 7 days.')).toBeTruthy();
  });
});
