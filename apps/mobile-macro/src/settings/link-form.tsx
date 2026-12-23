import type { AccountLink } from '@macrotracker/mobile-core';
import {
  AppButton,
  AppText,
  ErrorText,
  FieldRow,
  ListRow,
  Section,
  useAppTheme,
} from '@macrotracker/native-ui';
import { password as passwordRule } from '@macrotracker/shared';
import { useRef, useState } from 'react';

/** An invite or reset link instead of an email and password: it asks for the password to set. */
export function LinkForm({
  link,
  onSubmit,
  onCancel,
}: {
  link: AccountLink;
  /** Throws a sentence to show. */
  onSubmit: (password: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { scheme } = useAppTheme();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The keyboard's Go can come twice before the screen is drawn again.
  const running = useRef(false);

  async function submit() {
    if (running.current) return;
    setError(null);
    if (!passwordRule.safeParse(password).success) return setError('Use at least 10 characters.');
    if (password !== again) return setError('The passwords don’t match.');
    running.current = true;
    setBusy(true);
    try {
      await onSubmit(password);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const field = {
    placeholder: 'Required',
    secureTextEntry: true,
    textContentType: 'newPassword',
    autoComplete: 'new-password',
    keyboardAppearance: scheme,
  } as const;
  return (
    <>
      <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
        {link.type === 'invite'
          ? 'You’re invited. Choose a password for your new account.'
          : 'Choose a new password. Every device signed in to your account will be signed out.'}
      </AppText>
      <Section>
        <ListRow title="Server" value={link.serverUrl} />
      </Section>
      <Section footer="At least 10 characters.">
        <FieldRow
          title="New Password"
          testID="link-password"
          value={password}
          onChangeText={setPassword}
          {...field}
        />
        <FieldRow
          title="Confirm"
          testID="link-confirm"
          value={again}
          onChangeText={setAgain}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          {...field}
        />
      </Section>
      <ErrorText>{error}</ErrorText>
      <AppButton
        title={busy ? 'Signing In…' : 'Set Password and Sign In'}
        disabled={busy}
        testID="link-submit"
        onPress={() => void submit()}
      />
      <AppButton title="Use Email and Password" kind="plain" disabled={busy} onPress={onCancel} />
    </>
  );
}
