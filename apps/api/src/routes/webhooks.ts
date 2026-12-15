import {
  createdWebhook,
  createWebhookBody,
  errorBody,
  idParams,
  updateWebhookBody,
  webhook,
  webhookDelivery,
  webhookSecret,
} from '@macrotracker/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../plugins/auth.js';
import { audit } from '../services/audit.js';

const DESCRIPTION =
  'Deliveries are signed per the Standard Webhooks spec: `webhook-id`, `webhook-timestamp` and ' +
  '`webhook-signature` (`v1,` + base64 HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{body}`, keyed by ' +
  'the base64-decoded part of the secret after `whsec_`). Failed deliveries are retried 7 times over about a day.';

/**
 * Signed webhooks: account management, so a session only (never a personal
 * access token or an agent). Every change is audited; the URL itself isn't
 * (it may carry a receiver's token), only its host.
 */
export const webhookRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db, webhooks } = app.deps;
  const security = [{ bearer: [] }];
  const tags = ['webhooks'];
  const host = (url: string) => new URL(url).host;

  app.get(
    '/',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: 'My webhooks',
        description: DESCRIPTION,
        security,
        response: { 200: z.array(webhook) },
      },
    },
    async (req) => webhooks.list(authOf(req).userId),
  );

  app.post(
    '/',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: 'Add a webhook',
        description: `The signing secret is returned once. ${DESCRIPTION}`,
        security,
        body: createWebhookBody,
        response: { 201: createdWebhook, 400: errorBody, 409: errorBody },
      },
    },
    async (req, reply) => {
      const { userId } = authOf(req);
      const created = await webhooks.create(userId, req.body);
      await audit(db, req, {
        event: 'webhook.created',
        userId,
        details: { webhook_id: created.id, host: host(created.url), events: created.events },
      });
      return reply.status(201).send(created);
    },
  );

  app.patch(
    '/:id',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: 'Change a webhook, or turn it on or off',
        security,
        params: idParams,
        body: updateWebhookBody,
        response: { 200: webhook, 400: errorBody, 404: errorBody },
      },
    },
    async (req) => {
      const { userId } = authOf(req);
      const updated = await webhooks.update(userId, req.params.id, req.body);
      await audit(db, req, {
        event: 'webhook.updated',
        userId,
        details: {
          webhook_id: updated.id,
          host: host(updated.url),
          events: updated.events,
          active: updated.active,
          changed: Object.keys(req.body).filter((k) => req.body[k as keyof typeof req.body] !== undefined),
        },
      });
      return updated;
    },
  );

  app.delete(
    '/:id',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: 'Delete a webhook',
        description: 'Queued deliveries are dropped with it.',
        security,
        params: idParams,
        response: { 204: z.undefined(), 404: errorBody },
      },
    },
    async (req, reply) => {
      const { userId } = authOf(req);
      await webhooks.remove(userId, req.params.id);
      await audit(db, req, { event: 'webhook.deleted', userId, details: { webhook_id: req.params.id } });
      return reply.status(204).send();
    },
  );

  app.post(
    '/:id/rotate-secret',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: "Replace a webhook's signing secret",
        description:
          'The new secret is returned once and signs every delivery from now on, retries included.',
        security,
        params: idParams,
        response: { 200: webhookSecret, 404: errorBody },
      },
    },
    async (req) => {
      const { userId } = authOf(req);
      const secret = await webhooks.rotateSecret(userId, req.params.id);
      await audit(db, req, {
        event: 'webhook.secret_rotated',
        userId,
        details: { webhook_id: req.params.id },
      });
      return { secret };
    },
  );

  app.post(
    '/:id/test',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: 'Send a test delivery now',
        description:
          'A signed `webhook.test` event, tried once (no retries; it never counts toward turning the hook off). ' +
          'Works on a hook that is off.',
        security,
        params: idParams,
        response: { 200: webhookDelivery, 404: errorBody },
      },
    },
    async (req) => {
      const { userId } = authOf(req);
      const delivery = await webhooks.test(userId, req.params.id);
      // Audited: a test reveals whether an address answers.
      await audit(db, req, {
        event: 'webhook.tested',
        userId,
        details: {
          webhook_id: req.params.id,
          response_status: delivery.response_status,
          error: delivery.error,
        },
      });
      return delivery;
    },
  );

  app.get(
    '/:id/deliveries',
    {
      preHandler: app.requireAuth({ sessionOnly: true }),
      schema: {
        tags,
        summary: "A webhook's recent deliveries",
        description: 'Newest first, at most 50; kept for 14 days.',
        security,
        params: idParams,
        response: { 200: z.array(webhookDelivery), 404: errorBody },
      },
    },
    async (req) => webhooks.deliveries(authOf(req).userId, req.params.id),
  );
};
