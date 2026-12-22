import { router } from 'expo-router';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import type { ReactNode } from 'react';

/*
 * The real `app` directory, signed in, with the data still loading: every
 * address opens a screen, and a linked one has a way back to its tab.
 */

const mockSession = {
  ready: true,
  signedIn: true,
  serverUrl: 'http://100.64.0.7:8080',
  email: 'me@example.com',
};
jest.mock('../../src/session', () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => mockSession,
}));
jest.mock('../../src/fonts', () => ({ useAppFonts: () => true }));
jest.mock('../../src/sync/provider', () => ({
  SyncProvider: ({ children }: { children: ReactNode }) => children,
  useSync: () => ({ sync: null, status: null }),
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

it.each([
  '/',
  '/history',
  '/exercises',
  '/progress',
  '/workout',
  '/calendar',
  '/routines',
  '/schedule',
  '/statistics',
  '/report',
  '/measures',
  '/workouts/w1',
  '/exercises/e1',
  '/routines/new',
  '/settings',
  '/gyms/new',
])('%s still opens', async (url) => {
  await renderRouter('./app', { initialUrl: url });
  expect(screen).toHavePathname(url);
  expect(screen.queryByText('Unmatched Route')).toBeNull();
});

it.each(['/workout', '/settings', '/gyms/new'])('a link to %s has the tabs under it', async (url) => {
  await renderRouter('./app', { initialUrl: url });
  expect(router.canGoBack()).toBe(true);
  await act(async () => router.back());
  expect(screen).toHavePathname('/');
});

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
