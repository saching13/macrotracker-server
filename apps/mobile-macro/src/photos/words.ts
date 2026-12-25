/** When the server has no photos: said once, calmly, wherever it matters. */
export const PHOTOS_STAY = 'Photos stay on this phone. Your server doesn’t store them.';

/** Why there are no photos to show, by their state (provider.tsx). Neither tempts anyone to lose them. */
export const NO_PHOTOS = {
  'other-account':
    'The photos on this phone belong to another account, and aren’t all on its server yet. They’re kept here. Sign in to that account to see them.',
  error:
    'The photos on this phone couldn’t be opened. Close the app and open it again. Don’t delete the app: photos that aren’t on your server would be lost.',
} as const;
