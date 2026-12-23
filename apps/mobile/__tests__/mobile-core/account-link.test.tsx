import { SignInForm, parseAccountLink } from '@macrotracker/mobile-core';
import { fireEvent, render, screen } from '@testing-library/react-native';

const LINK = 'http://100.64.0.7:8080/accept-invite#type=invite&token_hash=abc%2B0123456789';

describe('parseAccountLink', () => {
  it('reads the links the server makes', () => {
    expect(parseAccountLink(` ${LINK}\n`)).toEqual({
      serverUrl: 'http://100.64.0.7:8080',
      type: 'invite',
      token: 'abc+0123456789',
    });
    expect(
      parseAccountLink('https://h.example/mt/reset-password#type=recovery&token_hash=0123456789'),
    ).toEqual({ serverUrl: 'https://h.example/mt', type: 'recovery', token: '0123456789' });
  });

  it('tells a link that was cut off from text that’s no link', () => {
    for (const cut of [
      'http://h/accept-invite',
      'http://h/accept-invite#type=invite',
      'http://h/accept-invite#type=invite&token_hash=short',
      'http://h/accept-invite#type=other&token_hash=0123456789',
      'http://h/accept-invite#type=invite&token_hash=0123456789%',
    ]) {
      expect(parseAccountLink(cut)).toBe('incomplete');
    }
    for (const other of ['', 'http://h', '100.64.0.7:8080', 'ftp://h/accept-invite#type=invite']) {
      expect(parseAccountLink(other)).toBeNull();
    }
  });
});

it('the sign-in form hands over a pasted link, and says it takes one', async () => {
  const onLink = jest.fn();
  await render(<SignInForm appName="Toy" onLink={onLink} onSubmit={async () => undefined} />);
  expect(screen.getByText(/paste its link here/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Server'), 'http://100.64.0.7:8080');
  expect(onLink).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Server'), LINK);
  expect(onLink).toHaveBeenCalledWith(expect.objectContaining({ type: 'invite' }));
});

it('a link that was cut off is explained when signing in', async () => {
  const onSubmit = jest.fn();
  await render(<SignInForm appName="Toy" onLink={jest.fn()} onSubmit={onSubmit} />);
  await fireEvent.changeText(screen.getByLabelText('Server'), 'http://h/accept-invite#type=invite');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign In' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t complete/);
  expect(onSubmit).not.toHaveBeenCalled();
});
