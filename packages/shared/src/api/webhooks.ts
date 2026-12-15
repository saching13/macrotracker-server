import { z } from 'zod';
import { workout } from '../fitness/api.js';
import { workoutPr } from '../fitness/stats-api.js';
import { localDate, weight } from './data.js';

/**
 * Signed webhooks (F8). Deliveries follow the Standard Webhooks spec
 * (https://www.standardwebhooks.com): a JSON body `{id, type, created_at,
 * data}` with `webhook-id`, `webhook-timestamp` and `webhook-signature`
 * (`v1,` + base64 HMAC-SHA256 of `id.timestamp.body` keyed by the base64
 * part of the `whsec_…` secret).
 */
export const WEBHOOK_EVENTS = ['workout.finished', 'pr.set', 'weight.logged'] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];
export const webhookEventType = z.enum(WEBHOOK_EVENTS).meta({ id: 'WebhookEventType' });

/** Sent only by `POST /v1/webhooks/{id}/test`; never subscribed to. */
export const WEBHOOK_TEST_EVENT = 'webhook.test';

export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export const webhook = z
  .object({
    id: z.uuid(),
    url: z.string(),
    description: z.string().nullable(),
    events: z.array(webhookEventType),
    /** Off when turned off by hand or by the server after repeated failures (`disabled_reason`). */
    active: z.boolean(),
    /** `failing`: the server turned it off after deliveries kept failing. Null while active. */
    disabled_reason: z.string().nullable(),
    /** Deliveries in a row that failed for good (every retry used up); reset by a success. */
    consecutive_failures: z.number().int(),
    created_at: z.string(),
    last_delivery: z
      .object({
        at: z.string(),
        status: z.enum(['succeeded', 'failed']),
        /** The receiver's HTTP status; null when it couldn't be reached. */
        response_status: z.number().int().nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'Webhook' });
export type Webhook = z.infer<typeof webhook>;

const webhookUrl = z
  .string()
  .trim()
  .max(2000)
  // A shape check only (this package builds without DOM or Node types); the
  // server parses the URL and checks where it points.
  .refine((u) => /^[a-z][a-z0-9+.-]*:\/\/[^\s/?#]+/i.test(u), 'not a URL');

export const createWebhookBody = z.object({
  url: webhookUrl,
  events: z.array(webhookEventType).min(1),
  description: z.string().trim().max(100).optional(),
});
export type CreateWebhookBody = z.infer<typeof createWebhookBody>;

export const updateWebhookBody = z
  .object({
    url: webhookUrl.optional(),
    events: z.array(webhookEventType).min(1).optional(),
    description: z.string().trim().max(100).nullable().optional(),
    /** Turning a hook back on clears `disabled_reason` and the failure count. */
    active: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'nothing to change');
export type UpdateWebhookBody = z.infer<typeof updateWebhookBody>;

export const webhookSecret = z
  .object({
    /** `whsec_` + base64 of 32 random bytes. Shown once; the server keeps it encrypted. */
    secret: z.string(),
  })
  .meta({ id: 'WebhookSecret' });

export const createdWebhook = webhook.extend({ secret: z.string() }).meta({ id: 'CreatedWebhook' });

export const webhookDelivery = z
  .object({
    id: z.uuid(),
    /** The `webhook-id` header and the body's `id`: the same on every retry, for deduplicating. */
    event_id: z.uuid(),
    event_type: z.string(),
    status: z.enum(WEBHOOK_DELIVERY_STATUSES),
    attempts: z.number().int(),
    response_status: z.number().int().nullable(),
    /** Why the last attempt failed (`timeout`, `blocked_address`, `http_500`, …); null after a success. */
    error: z.string().nullable(),
    created_at: z.string(),
    last_attempt_at: z.string().nullable(),
    /** When the next retry is due; null once it succeeded or failed for good. */
    next_attempt_at: z.string().nullable(),
  })
  .meta({ id: 'WebhookDelivery' });
export type WebhookDelivery = z.infer<typeof webhookDelivery>;

// ── Payloads (what receivers get; not API routes) ──

export const workoutFinishedData = z.object({ workout });
export const prSetData = z.object({
  workout_id: z.string(),
  title: z.string(),
  local_date: localDate,
  records: z.array(workoutPr).min(1),
});
export const weightLoggedData = z.object({ weight });
export const webhookTestData = z.object({ webhook_id: z.uuid(), message: z.string() });

export const webhookPayload = z.discriminatedUnion('type', [
  z.object({
    id: z.uuid(),
    type: z.literal('workout.finished'),
    created_at: z.string(),
    data: workoutFinishedData,
  }),
  z.object({ id: z.uuid(), type: z.literal('pr.set'), created_at: z.string(), data: prSetData }),
  z.object({
    id: z.uuid(),
    type: z.literal('weight.logged'),
    created_at: z.string(),
    data: weightLoggedData,
  }),
  z.object({
    id: z.uuid(),
    type: z.literal(WEBHOOK_TEST_EVENT),
    created_at: z.string(),
    data: webhookTestData,
  }),
]);
export type WebhookPayload = z.infer<typeof webhookPayload>;
