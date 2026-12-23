import type { Macros } from '@macrotracker/shared';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Dimensions, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FlowScreen, Question } from '../../src/plan/flow';
import { OptionList } from '../../src/plan/options';
import { blockHeights, macrosOf, WeekTargets } from '../../src/plan/week-targets';
import { STYLES } from '../../src/plan/words';
import { macroColors } from '../../src/ui/macro-colors';
import { setFocused } from '../../jest/expo-router-screens';
import { doubleTap } from '../../test/kit';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));
let mockEnergy = 'kcal';
jest.mock('../../src/data/hooks', () => ({ useProfile: () => ({ unit_energy: mockEnergy }) }));

beforeEach(() => {
  mockEnergy = 'kcal';
  // React Native's own stand-ins keep their calls from test to test.
  jest.clearAllMocks();
});
afterEach(() => {
  jest.restoreAllMocks();
  setFocused(true);
});

describe('FlowScreen', () => {
  type Props = Parameters<typeof FlowScreen>[0];
  const calls = () => ({ onBack: jest.fn(), onClose: jest.fn(), onButton: jest.fn() });
  const flow = (p: Partial<Props>) => (
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, left: 0, right: 0, bottom: 34 },
      }}
    >
      <FlowScreen
        title="New Goal"
        step={2}
        steps={6}
        onBack={jest.fn()}
        onClose={jest.fn()}
        button="Next"
        onButton={jest.fn()}
        {...p}
      >
        {p.children ?? <Question title="How fast?">{null}</Question>}
      </FlowScreen>
    </SafeAreaProvider>
  );
  const button = (name: string) => screen.getByRole('button', { name });
  /** The phone's back button, for the last screen that listens, as React Native does it. */
  let phoneBack: () => boolean | null | undefined;
  beforeEach(() => {
    const listeners: (() => boolean | null | undefined)[] = [];
    phoneBack = () => listeners.at(-1)?.();
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
      listeners.push(listener as never);
      return { remove: () => void listeners.splice(listeners.indexOf(listener as never), 1) } as never;
    });
  });

  it('says where it is, asks the question, and goes on, back or away', async () => {
    const on = calls();
    await render(flow(on));
    expect(screen.getByText('New Goal')).toBeTruthy();
    expect(screen.getByLabelText('Step 2 of 6')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'How fast?' })).toBeTruthy();
    await fireEvent.press(button('Next'));
    await fireEvent.press(button('Back'));
    await fireEvent.press(button('Close'));
    expect(Object.values(on).map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('the phone’s back button goes a step back, then closes', async () => {
    const on = calls();
    const app = await render(flow(on));
    await act(async () => expect(phoneBack()).toBe(true));
    expect([on.onBack, on.onClose].map((f) => f.mock.calls.length)).toEqual([1, 0]);
    await app.rerender(flow({ ...on, step: 1, onBack: null }));
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await act(async () => expect(phoneBack()).toBe(true));
    expect([on.onBack, on.onClose].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    await app.unmount();
    expect(phoneBack()).toBeUndefined();
  });

  it('leaves the phone’s back button to a sheet over it', async () => {
    const on = calls();
    setFocused(false);
    await render(flow(on));
    expect(phoneBack()).toBeUndefined();
  });

  it('two taps before it’s drawn again count once, and a later one counts', async () => {
    const on = calls();
    await render(flow(on));
    await act(async () => doubleTap(button('Next')));
    expect(on.onButton).toHaveBeenCalledTimes(1);
    await act(async () => doubleTap(button('Back')));
    expect(on.onBack).toHaveBeenCalledTimes(1);
    await fireEvent.press(button('Next'));
    expect(on.onButton).toHaveBeenCalledTimes(2);
  });

  it('while busy nothing on it can be used', async () => {
    const on = calls();
    const more = jest.fn();
    await render(flow({ ...on, busy: true, secondary: { title: 'Skip for Now', onPress: more } }));
    for (const name of ['Next', 'Back', 'Close', 'Skip for Now']) await fireEvent.press(button(name));
    await act(async () => expect(phoneBack()).toBe(true));
    for (const f of [...Object.values(on), more]) expect(f).not.toHaveBeenCalled();
  });

  it('disabled turns off only the way on', async () => {
    const on = calls();
    await render(flow({ ...on, disabled: true }));
    await fireEvent.press(button('Next'));
    await fireEvent.press(button('Back'));
    expect(on.onButton).not.toHaveBeenCalled();
    expect(on.onBack).toHaveBeenCalledTimes(1);
  });

  it('has room for a second way on', async () => {
    const onPress = jest.fn();
    await render(flow({ secondary: { title: 'Skip for Now', onPress } }));
    await fireEvent.press(button('Skip for Now'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shows and announces an error', async () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    const app = await render(flow({}));
    expect(say).not.toHaveBeenCalled();
    await app.rerender(flow({ error: 'Couldn’t save.' }));
    expect(screen.getByText('Couldn’t save.')).toBeTruthy();
    expect(say).toHaveBeenCalledWith('Couldn’t save.');
  });

  it('screen readers move to a new question, but not to the first, nor when only its answer changed', async () => {
    const send = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => undefined);
    const app = await render(flow({}));
    await app.rerender(
      flow({ children: <Question title="How fast?" detail="Slower is easier." children={null} /> }),
    );
    expect(send).not.toHaveBeenCalled();
    await app.rerender(flow({ step: 3, children: <Question title="Which diet?" children={null} /> }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(expect.anything(), 'focus');
    // A question within a step, such as one day of seven.
    await app.rerender(flow({ step: 3, children: <Question title="Tuesday" children={null} /> }));
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('OptionList', () => {
  it('marks what’s chosen, says each choice in full, and reports another', async () => {
    const onChange = jest.fn();
    await render(<OptionList name="Program style" options={STYLES} value="coached" onChange={onChange} />);
    expect(screen.getByLabelText('Program style')).toBeTruthy();
    const coached = screen.getByRole('button', { name: /^Coached, We work out your calories/ });
    expect(coached.props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(coached);
    expect(onChange).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: /^Manual, You enter every number/ }));
    expect(onChange).toHaveBeenCalledWith('manual');
  });

  it('can start with nothing chosen', async () => {
    await render(<OptionList name="Program style" options={STYLES} value={null} onChange={jest.fn()} />);
    expect(screen.queryByRole('button', { selected: true })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });
});

describe('blockHeights', () => {
  const m = (protein_g: number, carb_g: number, fat_g: number): Macros => ({
    kcal: 0,
    protein_g,
    carb_g,
    fat_g,
  });
  const sum = (h: readonly number[]) => h.reduce((a, b) => a + b);

  it('follows each macro’s share of the calories', () => {
    const h = blockHeights(m(144, 184, 82), 200, 30);
    const kcal = [576, 736, 738];
    h.forEach((v, i) => expect(v).toBeCloseTo((200 * kcal[i]!) / 2050, 6));
    expect(sum(h)).toBeCloseTo(200, 6);
  });

  it('keeps a macro with nothing tall enough for its number', () => {
    expect(blockHeights(m(192, 0, 0), 200, 30)).toEqual([140, 30, 30]);
  });

  it('splits evenly with no macros at all', () => {
    expect(blockHeights(m(0, 0, 0), 210, 30)).toEqual([70, 70, 70]);
  });

  it('never makes a block shorter than the least while there’s room', () => {
    for (const macros of [m(300, 1, 50), m(1, 300, 20), m(60, 10, 90), m(20, 20, 200)]) {
      const h = blockHeights(macros, 200, 40);
      expect(sum(h)).toBeCloseTo(200, 6);
      expect(Math.min(...h)).toBeGreaterThanOrEqual(40 - 1e-9);
    }
  });
});

describe('WeekTargets', () => {
  const DAY: Macros = { kcal: 2050, protein_g: 144, carb_g: 240, fat_g: 57 };
  const week = (over: Record<number, Macros | null> = {}) =>
    Array.from({ length: 7 }, (_, i) => (i in over ? over[i]! : DAY));
  const large = () => Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });

  it('is one element a day, in words', async () => {
    await render(<WeekTargets days={week({ 0: null })} today={1} />);
    expect(screen.getByLabelText('Monday: No target')).toBeTruthy();
    expect(
      screen.getByLabelText('Tuesday, today: 2,050 kcal, 144 grams protein, 240 grams carbs, 57 grams fat'),
    ).toBeTruthy();
    expect(
      screen.getByLabelText('Sunday: 2,050 kcal, 144 grams protein, 240 grams carbs, 57 grams fat'),
    ).toBeTruthy();
  });

  it('says the dates it’s given', async () => {
    const dates = ['21', '22', '23', '24', '25', '26', '27'].map((d) => `2026-12-${d}`);
    await render(<WeekTargets days={week()} today={2} dates={dates} />);
    expect(screen.getByLabelText(/^Wednesday, Dec 23, today: 2,050 kcal/)).toBeTruthy();
    expect(screen.getByLabelText(/^Monday, Dec 21: 2,050 kcal/)).toBeTruthy();
  });

  it('is in kJ for an account that uses them', async () => {
    mockEnergy = 'kj';
    await render(<WeekTargets days={week()} today={null} />);
    expect(screen.getByLabelText(/^Monday: 8,577 kJ, 144 grams protein/)).toBeTruthy();
    expect(screen.getAllByText('8,577')).toHaveLength(7);
  });

  it('has the full colors, with text that can be read on them, only for today', async () => {
    await render(<WeekTargets days={week()} today={1} />);
    const { protein } = macroColors.light;
    const block = (i: number) => StyleSheet.flatten(screen.getByTestId(`protein-${i}`).props.style);
    expect(block(1).backgroundColor).toBe(protein.fill);
    expect(block(0).backgroundColor).toBe(protein.tint);
    const number = screen.getAllByText('144')[1]!;
    expect(StyleSheet.flatten(number.props.style).color).toBe(protein.onFill);
    expect(screen.getAllByTestId('today-dot')).toHaveLength(1);
  });

  it('is a row a day at large text', async () => {
    large();
    await render(<WeekTargets days={week({ 0: null })} today={1} />);
    expect(screen.queryByTestId('protein-1')).toBeNull();
    expect(screen.getByLabelText(/^Tuesday, today: 2,050 kcal, 144 grams protein/)).toBeTruthy();
    expect(screen.getByText('Tuesday, today')).toBeTruthy();
    expect(screen.getAllByText('2,050 kcal')).toHaveLength(6);
    expect(screen.getByText('No target')).toBeTruthy();
  });

  it('takes the engine’s targets', () => {
    expect(macrosOf({ kcal: 2050, proteinG: 144, carbG: 240, fatG: 57, effectiveDate: null })).toEqual(DAY);
  });
});
