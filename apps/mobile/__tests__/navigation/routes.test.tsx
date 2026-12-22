import { router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';

/*
 * The real `app` directory, signed in, with the data still loading: every
 * address opens a screen, and a linked one has a way back to its tab.
 */

let mockSignedIn = true;
const mockListeners = new Set<() => void>();
const setSignedIn = (on: boolean) => {
  mockSignedIn = on;
  mockListeners.forEach((l) => l());
};
const mockSession = {
  ready: true,
  signedIn: true,
  serverUrl: 'http://100.64.0.7:8080',
  email: 'me@example.com',
};
jest.mock('../../src/session', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  return {
    SessionProvider: ({ children }: { children: ReactNode }) => children,
    useSession: () => ({
      ...mockSession,
      signedIn: useSyncExternalStore(
        (l) => {
          mockListeners.add(l);
          return () => mockListeners.delete(l);
        },
        () => mockSignedIn,
      ),
    }),
  };
});
jest.mock('../../src/fonts', () => ({ useAppFonts: () => true }));
jest.mock('../../src/sync/provider', () => ({
  SyncProvider: ({ children }: { children: ReactNode }) => children,
  useSyncStatus: () => ({
    phase: 'idle',
    lastSyncedAt: null,
    pending: 0,
    rejected: 0,
    error: null,
    retryAt: null,
    available: true,
    dbError: null,
    syncNow: () => undefined,
    resetLocal: async () => undefined,
  }),
}));
jest.mock('../../src/workout/provider', () => ({
  LiveWorkoutProvider: ({ children }: { children: ReactNode }) => children,
  useLiveWorkout: () => ({ live: null, snap: null }),
}));
jest.mock('../../src/photos/provider', () => ({
  PhotosProvider: ({ children }: { children: ReactNode }) => children,
  usePhotos: () => null,
}));
jest.mock('../../src/media/provider', () => ({
  MediaProvider: ({ children }: { children: ReactNode }) => children,
  useMedia: () => null,
}));

afterEach(() => setSignedIn(true));

it.each([
  '/',
  '/history',
  '/exercises',
  '/progress',
  '/workout',
  '/calendar',
  '/schedule',
  '/statistics',
  '/report',
  '/measures',
  '/measures/entries',
  '/measures/edit',
  '/muscles',
  '/photos',
  '/photos/add',
  '/pick-exercise',
  '/exercises/new/edit',
  '/workouts/w1',
  '/exercises/e1',
  '/routines/r1',
  '/routines/r1/edit',
  '/workouts/w1/edit',
  '/move-routine',
  '/finish',
  '/settings',
  '/account',
  '/goal-weight',
  '/gyms',
  '/gyms/new',
  '/licenses',
])('%s still opens', async (url) => {
  await renderRouter('./app', { initialUrl: url });
  expect(screen).toHavePathname(url);
  expect(screen.queryByText('Unmatched Route')).toBeNull();
});

it('the old routines list is the Workout tab', async () => {
  await renderRouter('./app', { initialUrl: '/routines' });
  expect(screen).toHavePathname('/');
});

it.each(['/workout', '/settings', '/move-routine', '/schedule', '/workouts/w1/edit', '/routines/r1/edit'])(
  'a link to %s has the tabs under it',
  async (url) => {
    await renderRouter('./app', { initialUrl: url });
    expect(router.canGoBack()).toBe(true);
    await act(async () => router.back());
    expect(screen).toHavePathname('/');
  },
);

it('a link to a workout has a tab’s root under it', async () => {
  const app = await renderRouter('./app', { initialUrl: '/workouts/w1' });
  expect(router.canGoBack()).toBe(true);
  await act(async () => router.back());
  expect(['/', '/history', '/exercises', '/progress']).toContain(app.getPathname());
});

it('opens a workout inside the tab it was tapped in', async () => {
  await renderRouter('./app', { initialUrl: '/history' });
  await act(async () => router.push('/workouts/w1'));
  expect(screen).toHaveSegments(['(tabs)', '(history)', 'workouts', '[id]']);
  await act(async () => router.back());
  expect(screen).toHavePathname('/history');
});

it('a link into Settings has Settings under it, then the tabs', async () => {
  await renderRouter('./app', { initialUrl: '/gyms/new' });
  await act(async () => router.back());
  expect(screen).toHavePathname('/settings');
  await act(async () => router.back());
  expect(screen).toHavePathname('/');
});

it('signing out from Account leaves only the sign-in screen', async () => {
  await renderRouter('./app', { initialUrl: '/history' });
  await act(async () => router.push('/settings'));
  await act(async () => router.push('/account'));
  await act(async () => setSignedIn(false));
  expect(screen).toHavePathname('/sign-in');
  expect(router.canGoBack()).toBe(false);
});
