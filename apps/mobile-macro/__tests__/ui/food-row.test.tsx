import { fireEvent, render, screen } from '@testing-library/react-native';
import { amountText, formatDay, formatTime, servingText } from '../../src/ui/format';
import { FoodRow } from '../../src/ui/food-row';

jest.mock('../../src/data/hooks', () => ({}));

it('opens and adds with separate buttons that say what they do', async () => {
  const open = jest.fn();
  const add = jest.fn();
  await render(
    <FoodRow title="Greek Yogurt" subtitle="200 g" value="146" unit="kcal" onPress={open} onAdd={add} />,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Greek Yogurt, 200 g, 146 kcal' }));
  expect([open.mock.calls.length, add.mock.calls.length]).toEqual([1, 0]);
  await fireEvent.press(screen.getByRole('button', { name: 'Add Greek Yogurt' }));
  expect([open.mock.calls.length, add.mock.calls.length]).toEqual([1, 1]);
});

it('has no second button when there’s nothing to add', async () => {
  await render(<FoodRow title="Oats" onPress={jest.fn()} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
});

it('writes amounts so they can be typed back, and never a small one as 0', () => {
  expect([200, 1.5, 1 / 3, 33.333, 1234.56, 0.004, 0].map(amountText)).toEqual([
    '200',
    '1.5',
    '0.33',
    '33.3',
    '1234.6',
    '0.004',
    '0',
  ]);
  expect(servingText(2, 'cup')).toBe('2 cup');
  expect(formatTime('08:05')).toMatch(/^8:05\sAM$/);
  expect(formatDay('2026-11-30', '2026-12-22')).toBe('Mon, Nov 30');
});
