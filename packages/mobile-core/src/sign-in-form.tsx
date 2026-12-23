import { AppButton, ErrorText, FieldRow, Section, useAppTheme } from '@macrotracker/native-ui';
import { loginBody } from '@macrotracker/shared';
import { useRef, useState } from 'react';
import { type AccountLink, parseAccountLink } from './account-link';
import { normalizeServerUrl } from './server-url';

export interface SignInValues {
  serverUrl: string;
  email: string;
  password: string;
}

export interface SignInFormProps {
  /** Whose server to ask for, like "MacroTracker". */
  appName: string;
  initialServerUrl?: string | null;
  initialEmail?: string | null;
  /** Called with an invite or reset link pasted as the server, to go on with that instead. */
  onLink?: (link: AccountLink) => void;
  onSubmit: (v: SignInValues) => Promise<void>;
}

/**
 * Server URL, email and password. Checks them with the same schema the
 * server uses before calling `onSubmit`, which throws to show an error.
 */
export function SignInForm({ appName, initialServerUrl, initialEmail, onLink, onSubmit }: SignInFormProps) {
  const { scheme } = useAppTheme();
  const [serverUrl, setServerUrl] = useState(initialServerUrl ?? '');
  const [email, setEmail] = useState(initialEmail ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The keyboard's Go isn't disabled with the button, and can come before the screen is drawn again.
  const running = useRef(false);

  function typeServer(text: string) {
    setServerUrl(text);
    const link = onLink ? parseAccountLink(text) : null;
    if (link && link !== 'incomplete') onLink?.(link);
  }

  async function submit() {
    if (running.current) return;
    setError(null);
    if (onLink && parseAccountLink(serverUrl) === 'incomplete') {
      return setError(
        'This link isn’t complete. Copy all of it, or ask the person who sent it for a new one.',
      );
    }
    const url = normalizeServerUrl(serverUrl);
    if (!url) return setError('Enter the server address, like http://100.64.0.7:8080.');
    if (!loginBody.shape.email.safeParse(email.trim()).success)
      return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');
    running.current = true;
    setBusy(true);
    try {
      await onSubmit({ serverUrl: url, email: email.trim(), password });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not reach the server.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Section
        footer={`Your ${appName} server. It can be on your tailnet or home network.${
          onLink ? ' If you were sent an invitation, paste its link here.' : ''
        }`}
      >
        <FieldRow
          title="Server"
          testID="sign-in-server"
          value={serverUrl}
          onChangeText={typeServer}
          placeholder="http://100.64.0.7:8080"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          keyboardAppearance={scheme}
        />
      </Section>
      <Section>
        <FieldRow
          title="Email"
          testID="sign-in-email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
          keyboardAppearance={scheme}
        />
        <FieldRow
          title="Password"
          testID="sign-in-password"
          value={password}
          onChangeText={setPassword}
          placeholder="Required"
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          keyboardAppearance={scheme}
        />
      </Section>
      <ErrorText>{error}</ErrorText>
      <AppButton
        title={busy ? 'Signing In…' : 'Sign In'}
        disabled={busy}
        testID="sign-in-submit"
        onPress={() => void submit()}
      />
    </>
  );
}
