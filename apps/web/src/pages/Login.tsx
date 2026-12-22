import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, ApiError, unwrap } from '../api/client';
import { useAuth } from '../auth';
import { AppButton, ErrorText, FieldRow, Section } from '../ui';

type Mode = 'signIn' | 'signUp';

/** Sign in, or (when the server allows it) create an account. */
export function LoginPage({ areaName }: { areaName: string }) {
  const { signIn, signUp } = useAuth();
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => unwrap(api.GET('/v1/meta')) });
  const open = meta.data?.signup === 'open';
  const [mode, setMode] = useState<Mode>('signIn');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const creating = open && mode === 'signUp';

  function switchTo(m: Mode) {
    setMode(m);
    setError(null);
    setConfirm('');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (creating && password !== confirm) {
      setError('The passwords don’t match.');
      return;
    }
    setBusy(true);
    try {
      if (creating) {
        await signUp(email.trim(), password, name.trim() || undefined);
      } else {
        await signIn(email.trim(), password);
      }
    } catch (err) {
      setError(messageFor(err, creating));
      setBusy(false);
    }
  }

  return (
    <main className="sign-in">
      <h1>{areaName}</h1>
      <p className="secondary">
        {creating
          ? 'Create an account to sync your phone and the web.'
          : open
            ? 'Sign in with the account you use in the app.'
            : 'Sign in with the account you use in the app. Accounts are by invite: ask the person who runs ' +
              'this server.'}
      </p>
      <form onSubmit={submit}>
        <Section footer={creating ? 'The password needs at least 10 characters.' : undefined}>
          {creating && (
            <FieldRow
              label="Name"
              aria-label="Name (optional)"
              placeholder="Optional"
              autoComplete="name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <FieldRow
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <FieldRow
            label="Password"
            type="password"
            autoComplete={creating ? 'new-password' : 'current-password'}
            required
            minLength={creating ? 10 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {creating && (
            <FieldRow
              label="Confirm"
              aria-label="Confirm password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          )}
        </Section>
        <ErrorText error={error} />
        <AppButton kind="filled" type="submit" wide disabled={busy}>
          {creating ? (busy ? 'Creating Account…' : 'Create Account') : busy ? 'Signing In…' : 'Sign In'}
        </AppButton>
      </form>
      {open && (
        <AppButton kind="plain" onClick={() => switchTo(creating ? 'signIn' : 'signUp')}>
          {creating ? 'I Have an Account' : 'Create an Account'}
        </AppButton>
      )}
    </main>
  );
}

function messageFor(err: unknown, creating: boolean): string {
  if (err instanceof ApiError) {
    if (!creating && err.status === 401) return 'Wrong email or password.';
    if (creating && err.status === 409) return 'An account with this email already exists. Sign in instead.';
    if (creating && err.status === 403) return 'This server doesn’t allow new accounts.';
    if (err.status === 429) return 'Too many attempts. Try again in a few minutes.';
  }
  return err instanceof Error ? err.message : creating ? 'Couldn’t create the account.' : 'Couldn’t sign in.';
}
