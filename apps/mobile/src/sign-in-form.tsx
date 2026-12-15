import { space, typography } from '@macrotracker/design-tokens';
import { loginBody } from '@macrotracker/shared';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { normalizeServerUrl } from './server-url';
import { useTheme } from './theme';
import { Button, Field } from './ui';

export interface SignInValues {
  serverUrl: string;
  email: string;
  password: string;
}

/**
 * Server URL, email and password. Checks them with the same schema the
 * server uses before calling `onSubmit`, which throws to show an error.
 */
export function SignInForm({
  initialServerUrl,
  onSubmit,
}: {
  initialServerUrl?: string | null;
  onSubmit: (v: SignInValues) => Promise<void>;
}) {
  const { colors } = useTheme();
  const [serverUrl, setServerUrl] = useState(initialServerUrl ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    const url = normalizeServerUrl(serverUrl);
    if (!url) return setError('Enter the server address, like http://100.64.0.7:8080.');
    if (!loginBody.shape.email.safeParse(email.trim()).success)
      return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      await onSubmit({ serverUrl: url, email: email.trim(), password });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <Field
        label="Server"
        testID="sign-in-server"
        value={serverUrl}
        onChangeText={setServerUrl}
        placeholder="http://100.64.0.7:8080"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        textContentType="URL"
      />
      <Field
        label="Email"
        testID="sign-in-email"
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="username"
        autoComplete="email"
      />
      <Field
        label="Password"
        testID="sign-in-password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        textContentType="password"
        autoComplete="current-password"
        onSubmitEditing={() => void submit()}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[typography.body, { color: colors.danger, marginTop: space.m }]}
        >
          {error}
        </Text>
      ) : null}
      <View style={{ marginTop: space.xl }}>
        <Button
          title={busy ? 'Signing in…' : 'Sign in'}
          disabled={busy}
          testID="sign-in-submit"
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}
