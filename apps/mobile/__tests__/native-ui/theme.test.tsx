import { apple } from '@macrotracker/design-tokens';
import * as kit from '@macrotracker/native-ui';
import { render, renderHook, screen } from '@testing-library/react-native';
import { useTheme } from 'expo-router';
import * as ReactNative from 'react-native';
import { StyleSheet } from 'react-native';

const mockScheme = jest.fn(() => 'light');
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockScheme(),
}));

const { AppText, Icon, useAppTheme } = kit;

afterEach(() => mockScheme.mockReturnValue('light'));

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

it.each(['light', 'dark'] as const)('gives navigation bars the %s look', async (scheme) => {
  mockScheme.mockReturnValue(scheme);
  const { result } = await renderHook(() => useTheme(), { wrapper: kit.NavigationTheme });
  expect(result.current.dark).toBe(scheme === 'dark');
});
