import { type AccountLink, type Credentials, SignInForm } from '@macrotracker/mobile-core';
import { AppText, ErrorText, Loading, Page, confirm } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../session';
import { useServerChange, useSyncStatus } from '../sync/provider';
import { connect, ConnectError, hostOf, signInMessage } from './connect';
import { LinkForm } from './link-form';
import { changes } from './words';

/**
 * Settings › Server › Change Server: sign in at another address. The current
 * session goes on until the new one takes its place; leaving at any point
 * gives the new one up.
 */
export function ChangeServerScreen() {
  const router = useRouter();
  const { email, openSession } = useSession();
  const change = useServerChange();
  const { dbError } = useSyncStatus();
  const [link, setLink] = useState<AccountLink | null>(null);
  const [refused, setRefused] = useState(false);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  const signIn = async (at: string, credentials: Credentials) => {
    if (!change) return;
    const next = await connect(openSession, at, credentials);
    try {
      const found = left.current ? null : await change.look(next);
      if (left.current || !found) return next.cancel();
      if (!found.same) {
        const ok = await confirm({
          title: 'Replace What’s on This Phone?',
          message: [
            `${next.email} at ${hostOf(next.serverUrl)} isn’t the account this phone has now.`,
            'Its diary, foods and recipes will replace the ones on this phone.',
            found.unsynced > 0
              ? `${changes(found.unsynced)} on this phone ${
                  found.unsynced === 1 ? 'hasn’t' : 'haven’t'
                } synced and will be lost.`
              : 'Everything on this phone has synced.',
          ].join(' '),
          action: 'Replace',
          destructive: true,
        });
        if (!ok || left.current) return next.cancel();
      }
      await change.adopt(next, found);
    } catch (e) {
      next.cancel();
      throw new ConnectError(signInMessage(e, next.serverUrl));
    }
    if (left.current) return;
    if (router.canGoBack()) router.back();
    else router.replace('/server');
  };

  if (dbError) {
    return (
      <Page>
        <AppText accessibilityRole="alert" color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
          The diary on this phone couldn’t be opened, so the app can’t tell whose it is. Close the app and
          open it again.
        </AppText>
      </Page>
    );
  }
  if (!change) return <Loading />;
  return (
    <Page>
      {link ? (
        <LinkForm
          link={link}
          onSubmit={(password) => signIn(link.serverUrl, { link, password })}
          onCancel={() => setLink(null)}
        />
      ) : (
        <>
          <SignInForm
            appName="MacroTracker"
            initialEmail={email}
            onLink={(l) => {
              // A reset signs every device out, this one too, before anything here could be canceled.
              setRefused(l.type === 'recovery');
              if (l.type === 'invite') setLink(l);
            }}
            onSubmit={({ serverUrl, email: as, password }) => signIn(serverUrl, { email: as, password })}
          />
          <ErrorText>
            {refused
              ? 'That link resets a password, which signs out every device. Open it in a browser, then sign in here.'
              : null}
          </ErrorText>
          <AppText variant="footnote" color="secondaryLabel" style={{ paddingHorizontal: 16 }}>
            You stay signed in to your current server until this works. If it’s another account, the app asks
            before replacing anything.
          </AppText>
        </>
      )}
    </Page>
  );
}
