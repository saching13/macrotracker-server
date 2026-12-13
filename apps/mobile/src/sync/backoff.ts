/**
 * Retry delay after `attempt` consecutive failures (1, 2, …): exponential,
 * capped, with "equal jitter" (half fixed, half random) so phones that lost
 * the server together don't come back in lockstep, yet never retry at once.
 */
export function backoffDelay(
  attempt: number,
  random: () => number,
  { baseMs = 2_000, maxMs = 5 * 60_000 }: { baseMs?: number; maxMs?: number } = {},
): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(exp / 2 + random() * (exp / 2));
}
