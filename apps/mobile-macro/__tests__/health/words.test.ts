import { WHERE } from '../../src/health/device';
import { problemText } from '../../src/health/words';

const result = { finished: true, denied: [], failed: { meal: 0, weight: 0 } };

it('says where to allow reading when it isn’t, and to wait only when it went wrong', () => {
  const text = (unread: 'denied' | 'failed' | null) =>
    problemText({ broken: false, result: { ...result, unread } });
  expect(text(null)).toBeNull();
  expect(text('denied')).toBe(`Apple Health doesn’t let this app read your weigh-ins. ${WHERE}`);
  expect(text('failed')).toMatch(/couldn’t be read .* The next sync tries again\./);
});
