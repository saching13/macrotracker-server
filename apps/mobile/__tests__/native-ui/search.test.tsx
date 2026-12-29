import { SearchField } from '@macrotracker/native-ui';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { type ComponentProps, createRef } from 'react';
import { Platform } from 'react-native';

jest.mock('expo-router', () => jest.requireActual<object>('../../jest/expo-router-screens'));

afterEach(() => jest.restoreAllMocks());

type Commands = NonNullable<NonNullable<ComponentProps<typeof SearchField>['ref']>['current']>;

describe('SearchField that keeps the bar, on Android, whose own field would cover the bar’s buttons', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'));

  it('is a field in the page: reports what’s typed, and clears', async () => {
    const onChange = jest.fn();
    await render(<SearchField keepBar placeholder="Foods" onChange={onChange} />);
    expect(screen.queryByLabelText('Clear Search')).toBeNull();
    await fireEvent.changeText(screen.getByRole('search', { name: 'Foods' }), 'oats');
    expect(onChange).toHaveBeenLastCalledWith('oats');
    expect(screen.getByLabelText('Foods').props.value).toBe('oats');
    await fireEvent.press(screen.getByRole('button', { name: 'Clear Search' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(screen.getByLabelText('Foods').props.value).toBe('');
  });

  it('can be cleared from code, like the system’s', async () => {
    const onChange = jest.fn();
    const ref = createRef<Commands>();
    await render(<SearchField ref={ref} keepBar placeholder="Foods" onChange={onChange} />);
    await fireEvent.changeText(screen.getByLabelText('Foods'), 'oats');
    await act(() => ref.current?.clearText());
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(() => ref.current?.focus()).not.toThrow();
  });
});

it.each([
  ['ios', true],
  ['android', false],
] as const)('is the system’s on %s when keepBar is %s', async (os, keepBar) => {
  jest.replaceProperty(Platform, 'OS', os);
  await render(<SearchField keepBar={keepBar} placeholder="Foods" onChange={() => {}} />);
  expect(screen.getByLabelText('Foods')).toBeTruthy();
  expect(screen.queryByRole('search')).toBeNull();
});
