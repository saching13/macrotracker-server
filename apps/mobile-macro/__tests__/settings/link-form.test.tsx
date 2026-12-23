import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { LinkForm } from '../../src/settings/link-form';

it('the keyboard’s Go sets the password once while it’s running, and again after it failed', async () => {
  let fail = (_: Error) => undefined as void;
  const onSubmit = jest.fn(() => new Promise<void>((_, reject) => (fail = reject)));
  await render(
    <LinkForm
      link={{ type: 'invite', serverUrl: 'http://h', token: 't' }}
      onSubmit={onSubmit}
      onCancel={() => undefined}
    />,
  );
  await fireEvent.changeText(screen.getByTestId('link-password'), 'long enough');
  await fireEvent.changeText(screen.getByTestId('link-confirm'), 'long enough');
  // Twice before the screen has drawn again.
  await act(async () => {
    const go = screen.getByTestId('link-confirm').props.onSubmitEditing as () => void;
    go();
    go();
  });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  await act(async () => fail(new Error('That didn’t work')));
  await fireEvent(screen.getByTestId('link-confirm'), 'submitEditing');
  expect(onSubmit).toHaveBeenCalledTimes(2);
});
