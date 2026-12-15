import { webhookPayload } from '@macrotracker/shared';
import { describe, expect, it } from 'vitest';
import { auditSystem } from '../../src/services/audit.js';
import { raised } from '../../src/services/webhook-events.js';
import {
  addressAllowed,
  checkWebhookUrl,
  newSecret,
  openSecret,
  sealSecret,
  signature,
  verifySignature,
  webhookKey,
} from '../../src/services/webhooks.js';

// The Standard Webhooks reference libraries' test vector.
const VECTOR = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};

describe('Standard Webhooks signing', () => {
  it('matches the spec test vector', () => {
    expect(signature(VECTOR.secret, VECTOR.id, VECTOR.timestamp, VECTOR.body)).toBe(VECTOR.signature);
    // The secret works with or without its prefix.
    expect(signature(VECTOR.secret.slice(6), VECTOR.id, VECTOR.timestamp, VECTOR.body)).toBe(
      VECTOR.signature,
    );
  });

  it('verifies like a receiver: signature, any listed v1, and timestamp tolerance', () => {
    const at = new Date(VECTOR.timestamp * 1000);
    const headers = {
      'webhook-id': VECTOR.id,
      'webhook-timestamp': String(VECTOR.timestamp),
      'webhook-signature': VECTOR.signature,
    };
    expect(verifySignature(VECTOR.secret, headers, VECTOR.body, at)).toBe(true);
    expect(
      verifySignature(
        VECTOR.secret,
        { ...headers, 'webhook-signature': `v1,bm9wZQ== ${VECTOR.signature}` },
        VECTOR.body,
        at,
      ),
    ).toBe(true);
    expect(verifySignature(VECTOR.secret, headers, '{"test": 2432232315}', at)).toBe(false);
    expect(verifySignature(newSecret(), headers, VECTOR.body, at)).toBe(false);
    expect(verifySignature(VECTOR.secret, { ...headers, 'webhook-id': 'msg_other' }, VECTOR.body, at)).toBe(
      false,
    );
    expect(verifySignature(VECTOR.secret, headers, VECTOR.body, new Date(at.getTime() + 301_000))).toBe(
      false,
    );
    expect(
      verifySignature(
        VECTOR.secret,
        { ...headers, 'webhook-signature': VECTOR.signature.replace('v1', 'v2') },
        VECTOR.body,
        at,
      ),
    ).toBe(false);
  });

  it('makes whsec_ secrets of 32 random bytes', () => {
    const a = newSecret();
    expect(a).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(Buffer.from(a.slice(6), 'base64')).toHaveLength(32);
    expect(newSecret()).not.toBe(a);
  });
});

describe('secrets at rest', () => {
  const key = webhookKey('x'.repeat(32));
  const id = '6f1c2f43-58a8-4c1d-9c55-1f1b9a0a0001';

  it('round-trips, and never contains the secret', () => {
    const secret = newSecret();
    const sealed = sealSecret(key, id, secret);
    expect(sealed).not.toContain(secret.slice(6, 20));
    expect(openSecret(key, id, sealed)).toBe(secret);
    expect(sealSecret(key, id, secret)).not.toBe(sealed); // a fresh IV each time
  });

  it("can't be opened with another key or moved to another hook", () => {
    const sealed = sealSecret(key, id, newSecret());
    expect(() => openSecret(webhookKey('y'.repeat(32)), id, sealed)).toThrow();
    expect(() => openSecret(key, '6f1c2f43-58a8-4c1d-9c55-1f1b9a0a0002', sealed)).toThrow();
  });

  it('derives a key distinct from its material', () => {
    expect(webhookKey('x'.repeat(32))).toHaveLength(32);
    expect(webhookKey('x'.repeat(32)).equals(Buffer.from('x'.repeat(32)))).toBe(false);
  });
});

describe('address policy', () => {
  it.each([
    '127.0.0.1',
    '127.8.9.10',
    '0.0.0.0',
    '169.254.169.254',
    '169.254.1.1',
    '100.100.100.200',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'ff02::1',
    'fd00:ec2::254',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '[::1]',
    'not-an-ip',
  ])('always refuses %s', (ip) => {
    expect(addressAllowed(ip, true)).toBe(false);
    expect(addressAllowed(ip, false)).toBe(false);
  });

  it.each([
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '100.64.0.1',
    '100.101.102.103',
    'fd12::1',
    '::ffff:10.0.0.1',
  ])('allows private %s only when WEBHOOK_ALLOW_PRIVATE', (ip) => {
    expect(addressAllowed(ip, true)).toBe(true);
    expect(addressAllowed(ip, false)).toBe(false);
  });

  it.each(['1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111'])('allows public %s', (ip) => {
    expect(addressAllowed(ip, false)).toBe(true);
    expect(addressAllowed(ip, true)).toBe(true);
  });

  it('checks URLs when they are saved', async () => {
    await expect(checkWebhookUrl('ftp://1.1.1.1/x', true)).rejects.toMatchObject({
      code: 'invalid_webhook_url',
    });
    await expect(checkWebhookUrl('http://u:p@1.1.1.1/', true)).rejects.toMatchObject({
      code: 'invalid_webhook_url',
    });
    await expect(checkWebhookUrl('http://127.0.0.1:8080/', true)).rejects.toMatchObject({
      code: 'webhook_url_blocked',
    });
    await expect(checkWebhookUrl('http://[::1]/', true)).rejects.toMatchObject({
      code: 'webhook_url_blocked',
    });
    await expect(checkWebhookUrl('http://169.254.169.254/latest', true)).rejects.toMatchObject({
      code: 'webhook_url_blocked',
    });
    await expect(checkWebhookUrl('http://localhost:3000/', true)).rejects.toMatchObject({
      code: 'webhook_url_blocked',
    });
    await expect(checkWebhookUrl('http://10.0.0.5/hook', false)).rejects.toMatchObject({
      code: 'webhook_url_blocked',
    });
    await expect(checkWebhookUrl('https://nothing-here.invalid/', true)).rejects.toMatchObject({
      code: 'webhook_url_unresolvable',
    });
    await expect(checkWebhookUrl('http://10.0.0.5/hook', true)).resolves.toBe('http://10.0.0.5/hook');
    await expect(checkWebhookUrl('http://100.88.1.2:8000/x?y=1', true)).resolves.toBe(
      'http://100.88.1.2:8000/x?y=1',
    );
    await expect(checkWebhookUrl('https://1.1.1.1/x', false)).resolves.toBe('https://1.1.1.1/x');
  });
});

describe('event detection', () => {
  const workout = (endedAt: string | null, deleted = false) =>
    ({ table: 'fit_workouts', deleted, endedAt }) as const;
  const weighIn = (weightKg: number, localDate = '2026-12-01', deleted = false) =>
    ({ table: 'weight_entries', deleted, weightKg, localDate }) as const;
  const END = '2026-12-01T10:00:00Z';

  it('raises workout.finished when a workout gets an end, once', () => {
    expect(raised('fit_workouts', null, { endedAt: END })).toBe('workout.finished');
    expect(raised('fit_workouts', null, { endedAt: null })).toBeNull();
    expect(raised('fit_workouts', workout(null), { endedAt: END })).toBe('workout.finished');
    expect(raised('fit_workouts', workout(END), { endedAt: END, title: 'x' })).toBeNull();
    expect(raised('fit_workouts', workout(END), { endedAt: '2026-12-01T11:00:00Z' })).toBeNull();
    // A tombstone brought back finished counts as new.
    expect(raised('fit_workouts', workout(END, true), { endedAt: END })).toBe('workout.finished');
    // An older app that doesn't send ended_at keeps the stored value.
    expect(raised('fit_workouts', workout(null), { title: 'x' })).toBeNull();
  });

  it('raises weight.logged for a new weigh-in or a changed value or date', () => {
    expect(raised('weight_entries', null, { weightKg: 80, localDate: '2026-12-01' })).toBe('weight.logged');
    expect(raised('weight_entries', weighIn(80, '2026-12-01', true), { weightKg: 80 })).toBe('weight.logged');
    expect(raised('weight_entries', weighIn(80), { weightKg: 80.5 })).toBe('weight.logged');
    expect(raised('weight_entries', weighIn(80), { localDate: '2026-12-02' })).toBe('weight.logged');
    expect(
      raised('weight_entries', weighIn(80), { weightKg: 80, localDate: '2026-12-01', source: 'x' }),
    ).toBeNull();
  });

  it('ignores other tables', () => {
    expect(raised('log_entries', null, {})).toBeNull();
  });
});

describe('payload schema', () => {
  it('accepts the test event', () => {
    expect(
      webhookPayload.safeParse({
        id: '6f1c2f43-58a8-4c1d-9c55-1f1b9a0a0001',
        type: 'webhook.test',
        created_at: '2026-12-01T00:00:00.000Z',
        data: { webhook_id: '6f1c2f43-58a8-4c1d-9c55-1f1b9a0a0002', message: 'hi' },
      }).success,
    ).toBe(true);
  });
});

describe('auditSystem', () => {
  it('logs and swallows a failed write, like audit()', async () => {
    const errors: string[] = [];
    const db = {
      insert: () => ({ values: () => Promise.reject(new Error('db down')) }),
    } as unknown as Parameters<typeof auditSystem>[0];
    await expect(
      auditSystem(db, { error: (_o, msg) => void errors.push(msg) }, { event: 'webhook.disabled' }),
    ).resolves.toBeUndefined();
    expect(errors).toEqual(['audit write failed']);
  });
});
