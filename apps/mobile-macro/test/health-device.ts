import type * as Device from '../src/health/device';
import type { HealthDevice, HealthRecord, HealthState, HealthWeight } from '../src/health/device';

/*
 * Apple Health for tests, which jest/setup.ts puts in place of the phone's
 * for every test (device.test.ts tests that one). It keeps records as Health
 * does: one for each key, and only this app's own can go.
 */

const fresh = () => ({
  state: 'available' as HealthState,
  /** What this app wrote, by kind and key. */
  records: new Map<string, HealthRecord>(),
  /** Weigh-ins of every app. */
  weights: [] as HealthWeight[],
  /** What the person doesn't allow. */
  denied: new Set<'weight' | 'meal' | 'read'>(),
  /** How reading weigh-ins fails, as Android's may. */
  readFails: null as 'denied' | 'failed' | null,
  asked: [] as Parameters<HealthDevice['ask']>[0][],
  /** Every call that could change something, in order. */
  calls: [] as string[],
  read: [] as { from: string; to: string }[],
  /** Runs before and after the change itself; may throw, as when the app is killed there. */
  step: null as ((at: 'before' | 'after') => void | Promise<void>) | null,
});

export const phoneHealth = Object.assign(fresh(), {
  reset: () => void Object.assign(phoneHealth, fresh()),
  meals: () => [...phoneHealth.records.values()].filter((r) => r.kind === 'meal'),
  weighIns: () => [...phoneHealth.records.values()].filter((r) => r.kind === 'weight'),
});

export const healthDevice: HealthDevice = {
  state: async () => phoneHealth.state,
  ask: async (p) => void phoneHealth.asked.push({ ...p }),
  async weights(from, to) {
    phoneHealth.read.push({ from, to });
    if (phoneHealth.readFails) throw refused(phoneHealth.readFails);
    // iOS answers with nothing when it isn't allowed.
    if (phoneHealth.denied.has('read')) return [];
    return phoneHealth.weights.filter((w) => w.at >= from && w.at <= to);
  },
  async save(r) {
    phoneHealth.calls.push(`save ${r.kind} ${r.key}`);
    await phoneHealth.step?.('before');
    if (phoneHealth.denied.has(r.kind)) throw refused();
    phoneHealth.records.set(`${r.kind} ${r.key}`, r);
    await phoneHealth.step?.('after');
  },
  async remove(kind, key) {
    phoneHealth.calls.push(`remove ${kind} ${key}`);
    await phoneHealth.step?.('before');
    if (phoneHealth.denied.has(kind)) throw refused();
    phoneHealth.records.delete(`${kind} ${key}`);
    await phoneHealth.step?.('after');
  },
};

function refused(code: 'denied' | 'failed' = 'denied') {
  const { HealthError } = jest.requireActual<typeof Device>('../src/health/device');
  return new HealthError(code);
}
export const failure = () => refused('failed');
