import { apple } from '@macrotracker/design-tokens';
import * as kit from '@macrotracker/native-ui';
import { render, renderHook, screen } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { StyleSheet } from 'react-native';

const { AppText, Icon, useAppTheme } = kit;

afterEach(() => jest.restoreAllMocks());

it('resolves react-native to the app’s copy', () => {
  expect(kit.__reactNative).toBe(ReactNative.View);
});

it('uses the system font and scales with Dynamic Type', async () => {
  await render(<AppText variant="headline">Push Day</AppText>);
  const t = screen.getByText('Push Day');
  expect(t).toHaveStyle({ fontSize: 17, lineHeight: 22, fontWeight: '600' });
  expect(StyleSheet.flatten(t.props.style).fontFamily).toBeUndefined();
  expect(t.props.allowFontScaling).not.toBe(false);
});

it('uses the system’s colors on iOS, and the readable blues as hex', async () => {
  const { result } = await renderHook(() => useAppTheme());
  expect(result.current.colors.label).toEqual(ReactNative.PlatformColor('label'));
  expect(result.current.colors.tintText).toBe(apple.colors.light.tintText);
  expect(result.current.colors.tintFill).toBe(apple.colors.light.tintFill);
  expect(result.current.hex).toBe(apple.colors.light);
});

it('hides icons from screen readers', async () => {
  await render(<Icon name="trash" />);
  expect(screen.queryByTestId('icon-trash')).toBeNull();
  expect(screen.getByTestId('icon-trash', { includeHiddenElements: true })).toBeTruthy();
});
