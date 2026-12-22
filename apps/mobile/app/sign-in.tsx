import { AppText, Page } from '@macrotracker/native-ui';
import { useSession } from '../src/session';
import { SignInForm } from '../src/sign-in-form';

export default function SignIn() {
  const { serverUrl, signIn } = useSession();
  return (
    <Page noHeader>
      <AppText variant="largeTitle" accessibilityRole="header">
        MacroTracker Fitness
      </AppText>
      <SignInForm initialServerUrl={serverUrl} onSubmit={(v) => signIn(v.serverUrl, v.email, v.password)} />
    </Page>
  );
}
