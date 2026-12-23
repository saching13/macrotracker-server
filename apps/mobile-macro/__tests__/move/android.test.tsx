import { renderRouter, screen } from 'expo-router/testing-library';
import { MoveScreen } from '../../src/move/move-screen';

/* Android can't open another app's folder: the screen says so instead of offering it. */

jest.mock('../../src/move/old-files', () => ({ canReadOldApp: false }));
jest.mock('../../src/sync/provider', () => ({}));

it('says why it isn’t offered, and what to do', async () => {
  await renderRouter({ index: MoveScreen });
  expect(screen.getByText(/Android keeps every app’s files private/)).toBeTruthy();
  expect(screen.getByText(/star those foods again here/)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
