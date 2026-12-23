import { AppText, Page } from '@macrotracker/native-ui';
import { SignInForm } from '@macrotracker/mobile-core';
import { useSession } from '../src/session';

export default function SignIn() {
  const { serverUrl, signIn } = useSession();
  return (
    <Page noHeader>
      <AppText variant="largeTitle" accessibilityRole="header">
        MacroTracker
      </AppText>
      <SignInForm
        appName="MacroTracker"
        initialServerUrl={serverUrl}
        onSubmit={(v) => signIn(v.serverUrl, v.email, v.password)}
      />
    </Page>
  );
}
