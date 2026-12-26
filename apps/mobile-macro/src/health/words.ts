import { HEALTH, WHERE } from './device';
import type { HealthRun } from './runner';
import type { SentKind } from './wanted';

const NAMES: Record<SentKind, readonly [one: string, many: string]> = {
  meal: ['meal', 'meals'],
  weight: ['weigh-in', 'weigh-ins'],
};

/** What went wrong in the last sync with Health; null when nothing did. */
export function problemText({ result, broken }: Pick<HealthRun, 'result' | 'broken'>): string | null {
  if (broken) return `The last sync with ${HEALTH} broke off. The next one goes on from there.`;
  if (!result) return null;
  const { denied, failed, unread } = result;
  const lines: string[] = [];
  if (denied.length > 0) {
    lines.push(
      `${HEALTH} doesn’t let this app save your ${denied.map((k) => NAMES[k][1]).join(' and ')}. ${WHERE}`,
    );
  }
  for (const kind of ['weight', 'meal'] as const) {
    const n = failed[kind];
    if (n > 0) {
      lines.push(
        `${n} ${NAMES[kind][n === 1 ? 0 : 1]} couldn’t be changed in ${HEALTH}. The next sync tries again.`,
      );
    }
  }
  if (unread === 'denied') lines.push(`${HEALTH} doesn’t let this app read your weigh-ins. ${WHERE}`);
  if (unread === 'failed')
    lines.push(`Weigh-ins couldn’t be read from ${HEALTH}. The next sync tries again.`);
  return lines.join('\n\n') || null;
}
