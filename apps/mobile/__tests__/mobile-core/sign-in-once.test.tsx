import { SignInForm } from '@macrotracker/mobile-core';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

it('the keyboard’s Go and the button sign in once while it’s running, and again after it failed', async () => {
  let fail = (_: Error) => undefined as void;
  const onSubmit = jest.fn(() => new Promise<void>((_, reject) => (fail = reject)));
  await render(
    <SignInForm
      appName="Test"
      initialServerUrl="http://h"
      initialEmail="me@example.com"
      onSubmit={onSubmit}
    />,
  );
  const field = screen.getByLabelText('Password');
  await fireEvent.changeText(field, 'correct horse');
  await fireEvent(field, 'submitEditing');
  await fireEvent(field, 'submitEditing');
  // Even before the screen has drawn again.
  await act(async () => {
    const go = field.props.onSubmitEditing as () => void;
    go();
    go();
  });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  await act(async () => fail(new Error('Wrong email or password')));
  expect(screen.getByText('Wrong email or password')).toBeTruthy();
  await fireEvent(field, 'submitEditing');
  expect(onSubmit).toHaveBeenCalledTimes(2);
});
