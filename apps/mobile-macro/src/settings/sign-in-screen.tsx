import { type AccountLink, type Credentials, SignInForm, parseAccountLink } from '@macrotracker/mobile-core';
import { AppText, ErrorText, Page } from '@macrotracker/native-ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useSession } from '../session';
import { connect } from './connect';
import { LinkForm } from './link-form';

/**
 * Signed out: the server's address, then the account. An invite or reset link
 * can be pasted as the server, or open the app as `mtmacro://sign-in?link=…`.
 */
export function SignInScreen() {
  const { serverUrl, openSession } = useSession();
  const { link: opened } = useLocalSearchParams<{ link?: string }>();
  const given = opened ? parseAccountLink(opened) : null;
  // Undefined until one is pasted or put away; the one the app was opened with goes first.
  const [chosen, setChosen] = useState<AccountLink | null>();
  const link = chosen === undefined ? (given === 'incomplete' ? null : given) : chosen;

  const signIn = async (at: string, credentials: Credentials) => {
    const next = await connect(openSession, at, credentials);
    try {
      await next.accept();
    } catch (e) {
      next.cancel();
      throw e;
    }
  };

  return (
    <Page noHeader>
      {/* At the largest text it broke inside the word. */}
      <AppText variant="largeTitle" accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit>
        MacroTracker
      </AppText>
      {link ? (
        <LinkForm
          key={link.token}
          link={link}
          onSubmit={(password) => signIn(link.serverUrl, { link, password })}
          onCancel={() => setChosen(null)}
        />
      ) : (
        <>
          <AppText color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
            Sign in with your account on your server.
          </AppText>
          <ErrorText>
            {given === 'incomplete'
              ? 'The link that opened the app isn’t complete. Ask the person who sent it for a new one.'
              : null}
          </ErrorText>
          <SignInForm
            appName="MacroTracker"
            initialServerUrl={serverUrl}
            onLink={setChosen}
            onSubmit={({ serverUrl: at, email, password }) => signIn(at, { email, password })}
          />
        </>
      )}
    </Page>
  );
}
