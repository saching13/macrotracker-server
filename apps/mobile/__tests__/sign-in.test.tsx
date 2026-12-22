import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { normalizeServerUrl } from '../src/server-url';
import { SignInForm } from '../src/sign-in-form';

describe('normalizeServerUrl', () => {
  it('defaults to plain HTTP for tailnet and LAN addresses', () => {
    expect(normalizeServerUrl(' 100.64.0.7:8080/ ')).toBe('http://100.64.0.7:8080');
    expect(normalizeServerUrl('HTTPS://mt.example.ts.net')).toBe('https://mt.example.ts.net');
    expect(normalizeServerUrl('http://nas.lan/mt/')).toBe('http://nas.lan/mt');
  });

  it('drops an API prefix the app adds itself', () => {
    expect(normalizeServerUrl('http://nas.lan/macro/')).toBe('http://nas.lan');
    expect(normalizeServerUrl('nas.lan:8080/mt/fitness/v1')).toBe('http://nas.lan:8080/mt');
    expect(normalizeServerUrl('http://nas.lan/v1')).toBe('http://nas.lan');
  });

  it('rejects what is not an http(s) URL', () => {
    expect(normalizeServerUrl('')).toBeNull();
    expect(normalizeServerUrl('ftp://host')).toBeNull();
    expect(normalizeServerUrl('http://')).toBeNull();
  });
});

describe('SignInForm', () => {
  it('submits the normalized server URL and trimmed email', async () => {
    const onSubmit = jest.fn(async () => undefined);
    await render(<SignInForm onSubmit={onSubmit} />);
    await fireEvent.changeText(screen.getByLabelText('Server'), '100.64.0.7:8080');
    await fireEvent.changeText(screen.getByLabelText('Email'), ' me@example.com ');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'correct horse');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign In' }));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        serverUrl: 'http://100.64.0.7:8080',
        email: 'me@example.com',
        password: 'correct horse',
      }),
    );
  });

  it('shows the server error', async () => {
    await render(
      <SignInForm
        initialServerUrl="http://h"
        onSubmit={async () => {
          throw new Error('Wrong email or password');
        }}
      />,
    );
    await fireEvent.changeText(screen.getByLabelText('Email'), 'me@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'nope');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText('Wrong email or password')).toBeTruthy();
  });

  it('lets the system fill in the saved account, and signs in from the keyboard', async () => {
    const onSubmit = jest.fn(async () => undefined);
    await render(<SignInForm initialServerUrl="http://h" onSubmit={onSubmit} />);
    expect(screen.getByLabelText('Email').props).toMatchObject({
      textContentType: 'username',
      autoComplete: 'email',
    });
    expect(screen.getByLabelText('Password').props).toMatchObject({
      textContentType: 'password',
      autoComplete: 'current-password',
      secureTextEntry: true,
    });
    await fireEvent.changeText(screen.getByLabelText('Email'), 'me@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'correct horse');
    await fireEvent(screen.getByLabelText('Password'), 'submitEditing');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });
});
