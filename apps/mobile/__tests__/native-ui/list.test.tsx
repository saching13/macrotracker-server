import { FieldRow, ListRow, RowContent, Section, SwitchRow } from '@macrotracker/native-ui';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, View } from 'react-native';

const original = Dimensions.get('window');
const setFontScale = (fontScale: number) =>
  act(async () => Dimensions.set({ window: { ...original, fontScale } }));
afterEach(() => setFontScale(original.fontScale));

it('reads a row as one element, and wraps at large text', async () => {
  await render(<ListRow title="Gyms and Plates" value="Home Gym" onPress={() => {}} />);
  expect(screen.getByRole('button', { name: 'Gyms and Plates: Home Gym' })).toBeTruthy();
  expect(screen.getByText('Home Gym').props.numberOfLines).toBeUndefined();
});

it('puts the value under the title at accessibility text sizes', async () => {
  await setFontScale(1);
  await render(<ListRow testID="row" title="Weight" value="kg" />);
  expect(screen.getByTestId('row-content')).toHaveStyle({ flexDirection: 'row' });
  await setFontScale(2);
  expect(screen.getByTestId('row-content')).toHaveStyle({ flexDirection: 'column' });
});

it('puts a control under the title at accessibility text sizes, so neither squeezes the other', async () => {
  await setFontScale(1);
  await render(<RowContent testID="date" title="Date" control={<View testID="picker" />} />);
  expect(screen.getByTestId('date')).toHaveStyle({ flexDirection: 'row' });
  expect(screen.getByTestId('date')).toContainElement(screen.getByTestId('picker'));
  await setFontScale(2);
  expect(screen.getByTestId('date')).toHaveStyle({ flexDirection: 'column' });
  expect(screen.getByTestId('picker').parent).toHaveStyle({ alignSelf: 'flex-start' });
});

it('does nothing when a disabled row is pressed', async () => {
  const onPress = jest.fn();
  await render(<ListRow title="Sync Now" onPress={onPress} disabled />);
  await fireEvent.press(screen.getByRole('button', { name: 'Sync Now' }));
  expect(onPress).not.toHaveBeenCalled();
});

it('draws no separator for a skipped child', async () => {
  await render(
    <Section title="Account">
      {null}
      <ListRow title="A" />
      {false}
      <ListRow title="B" />
    </Section>,
  );
  expect(screen.getAllByTestId('separator')).toHaveLength(1);
  expect(screen.getByRole('header', { name: 'Account' })).toBeTruthy(); // not uppercased
});

it('labels a switch and a field by their row title', async () => {
  const onChange = jest.fn();
  const onChangeText = jest.fn();
  await render(
    <Section>
      <SwitchRow title="Progress Photos" value onChange={onChange} />
      <FieldRow title="Goal" value="80" onChangeText={onChangeText} />
    </Section>,
  );
  await fireEvent(screen.getByRole('switch', { name: 'Progress Photos' }), 'valueChange', false);
  expect(onChange).toHaveBeenCalledWith(false);
  await fireEvent.changeText(screen.getByLabelText('Goal'), '81');
  expect(onChangeText).toHaveBeenCalledWith('81');
});
