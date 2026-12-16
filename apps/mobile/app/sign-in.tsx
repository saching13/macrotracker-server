import { space, typography } from '@macrotracker/design-tokens';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../src/session';
import { SignInForm } from '../src/sign-in-form';
import { useTheme } from '../src/theme';

export default function SignIn() {
  const { serverUrl, signIn } = useSession();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.groupedBackground }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingTop: insets.top + space.xl * 2,
          paddingBottom: insets.bottom + space.xl,
          paddingHorizontal: space.l,
        }}
      >
        <Text accessibilityRole="header" style={[typography.largeTitle, { color: colors.label }]}>
          Sign in
        </Text>
        <Text style={[typography.body, { color: colors.secondaryLabel, marginTop: space.s }]}>
          Use your MacroTracker server account. The server can be on your tailnet or home network.
        </Text>
        <SignInForm initialServerUrl={serverUrl} onSubmit={(v) => signIn(v.serverUrl, v.email, v.password)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
