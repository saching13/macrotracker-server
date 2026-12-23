import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import Fastify, { LogController, type FastifyInstance, type FastifyPluginAsync } from 'fastify';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { JWTVerifyGetKey } from 'jose';
import { trustProxySetting, type Config } from './config.js';
import { createDatabase, type Database, type Db } from './db/client.js';
import { authPlugin } from './plugins/auth.js';
import { registerErrorHandling } from './plugins/errors.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { pageRoutes } from './routes/pages.js';
import { dataRoutes } from './routes/data.js';
import { libraryRoutes } from './routes/library.js';
import { fitnessMcpRoutes } from './routes/fitness-mcp.js';
import { fitnessRoutes } from './routes/fitness/index.js';
import { mcpRoutes } from './routes/mcp.js';
import { oauthRoutes } from './routes/oauth.js';
import { syncRoutes, type SyncedChange } from './routes/sync.js';
import { webRoutes } from './routes/web.js';
import { systemRoutes } from './routes/system.js';
import { webhookRoutes } from './routes/webhooks.js';
import type { HevyOptions } from './services/fitness-import/hevy.js';
import { CatalogMediaStore } from './services/catalog-media.js';
import { GoTrue } from './services/gotrue.js';
import { fsErrorFields, PhotoStore } from './services/photos.js';
import { FitnessCatalog } from './services/fitness-catalog.js';
import { FitnessDataService } from './services/fitness-data.js';
import { FITNESS_DOMAIN, MACRO_DOMAIN, SYNC_DOMAINS } from './services/sync.js';
import { setWebhookEvents } from './services/webhook-events.js';
import { WebhookService, webhookKey } from './services/webhooks.js';
import { version } from './version.js';

export interface Deps {
  config: Config;
  db: Db;
  gotrue: GoTrue;
  /** Progress photo files (PHOTOS_DIR); account deletion and sync clean them up even with PHOTOS_ENABLED off. */
  photos: PhotoStore;
  /** Webhook subscriptions and delivery (the worker is started by index.ts). */
  webhooks: WebhookService;
  /** Exercise media files (CATALOG_MEDIA_DIR), shared by every FitnessCatalog. */
  catalogMedia: CatalogMediaStore;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: Deps;
  }
}

export interface BuildOptions {
  config: Config;
  /** Injected in tests; otherwise created from config and closed with the app. */
  database?: Database;
  gotrue?: GoTrue;
  jwks?: JWTVerifyGetKey;
  logger?: boolean;
  /** Tests: where log lines go (at config.LOG_LEVEL), to check what reaches the log. */
  logStream?: { write(line: string): void };
  /** Tests only: a recorded-fixture Hevy instead of api.hevyapp.com. */
  hevy?: HevyOptions;
}

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;

export async function buildApp(opts: BuildOptions): Promise<FastifyInstance> {
  const { config } = opts;
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
            ...(opts.logStream
              ? { stream: opts.logStream }
              : config.NODE_ENV === 'development'
                ? { transport: { target: 'pino-pretty' } }
                : {}),
          },
    // Clients may send their own id so app and server logs line up; anything
    // odd-looking is replaced rather than echoed.
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
    },
    logController: new LogController({
      requestIdLogLabel: 'request_id',
      // Container health probes would otherwise flood the log.
      disableRequestLogging: (req) => req.url === '/healthz' || req.url === '/readyz',
    }),
    bodyLimit: config.BODY_LIMIT_BYTES,
    trustProxy: trustProxySetting(config.TRUST_PROXY),
    routerOptions: { ignoreTrailingSlash: true },
  }).withTypeProvider<ZodTypeProvider>();

  const database = opts.database ?? createDatabase(config.DATABASE_URL, config.DB_POOL_MAX);
  if (!opts.database) app.addHook('onClose', () => database.close());
  const catalogMedia = new CatalogMediaStore(config.CATALOG_MEDIA_DIR, {
    recheckMs: config.CATALOG_MEDIA_RECHECK_MS,
    warn: (message) => app.log.warn(message),
  });
  app.decorate('deps', {
    config,
    db: database.db,
    gotrue: opts.gotrue ?? new GoTrue(config.GOTRUE_URL, config.JWT_SECRET, config.JWT_ISSUER),
    photos: new PhotoStore(database.db, config.PHOTOS_DIR),
    webhooks: new WebhookService(
      database.db,
      new FitnessDataService(database.db, new FitnessCatalog(database.db, catalogMedia)),
      {
        key: webhookKey(config.WEBHOOK_SECRET_KEY ?? config.JWT_SECRET),
        allowPrivate: config.WEBHOOK_ALLOW_PRIVATE,
        timeoutMs: config.WEBHOOK_TIMEOUT_MS,
        log: app.log,
      },
    ),
    catalogMedia,
  });
  app.addHook('onClose', () => app.deps.webhooks.stop());
  // Off: writes record no webhook events (nothing to send later).
  setWebhookEvents(database.db, config.WEBHOOKS_ENABLED);

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app, config.BODY_LIMIT_BYTES);
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        // blob: for exercise media, which the web app fetches with its token and shows from blob URLs.
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        // Over plain HTTP (a tailnet or LAN address) upgrading would break
        // every script and stylesheet.
        upgradeInsecureRequests: config.PUBLIC_URL.startsWith('https://') ? [] : null,
      },
    },
    // HSTS only makes sense once the server is behind HTTPS.
    hsts: config.PUBLIC_URL.startsWith('https://'),
  });
  await app.register(fastifyCors, {
    origin: (origin, cb) => cb(null, !origin || config.WEB_ORIGINS.includes(origin)),
    credentials: true,
    allowedHeaders: ['authorization', 'content-type', 'x-csrf-token', 'x-request-id'],
    exposedHeaders: ['x-request-id'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    maxAge: 600,
  });
  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, { max: config.RATE_LIMIT_MAX, timeWindow: '1 minute' });

  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'MacroTracker server API',
        version,
        description:
          'REST API for the MacroTracker app, web app and agents. MCP is served separately at /macro/mcp and /fitness/mcp.',
        license: { name: 'MIT', identifier: 'MIT' },
      },
      components: {
        securitySchemes: {
          bearer: {
            type: 'http',
            scheme: 'bearer',
            description: 'A session access token from /v1/auth/login, or a personal access token (mt_pat_…).',
          },
        },
      },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });

  await app.register(authPlugin, { jwks: opts.jwks });
  await app.register(systemRoutes);
  await app.register(authRoutes, { prefix: '/v1/auth' });
  await app.register(accountRoutes, { prefix: '/v1' });
  await app.register(adminRoutes, { prefix: '/v1/admin' });
  if (config.WEBHOOKS_ENABLED) await app.register(webhookRoutes, { prefix: '/v1/webhooks' });
  for (const domain of SYNC_DOMAINS) {
    if (domain === FITNESS_DOMAIN && !config.FITNESS_ENABLED) continue;
    await app.register(syncRoutes, {
      prefix: `/${domain.def.name}/v1/sync`,
      domain,
      ...(domain === FITNESS_DOMAIN ? { afterWrite: photoUpkeep(app) } : {}),
    });
  }
  await app.register(dataRoutes, { prefix: '/macro/v1' });
  await app.register(libraryRoutes, { prefix: '/macro/v1/library' });
  await app.register(legacyMacroRoutes, { prefix: '/v1' });
  if (config.FITNESS_ENABLED) {
    await app.register(fitnessRoutes, { prefix: '/fitness/v1', ...(opts.hevy ? { hevy: opts.hevy } : {}) });
  }
  await app.register(mcpRoutes, { config });
  await app.register(fitnessMcpRoutes, { config });
  await app.register(oauthRoutes, { config });
  await app.register(pageRoutes);
  await app.register(webRoutes);

  app.get('/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}

/**
 * The nutrition API at the addresses it had before /macro/v1: the Flutter app syncs through them, so they stay until
 * nobody uses it. Left out of the API document; new clients use /macro/v1.
 */
const legacyMacroRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('onRoute', (route) => {
    route.schema = { ...route.schema, hide: true };
  });
  await app.register(syncRoutes, { prefix: '/sync', domain: MACRO_DOMAIN });
  await app.register(dataRoutes);
  await app.register(libraryRoutes, { prefix: '/library' });
};

/**
 * After a push or bootstrap that touches a progress photo row: restarts the
 * grace period of the files the synced rows name (so bytes uploaded long
 * before their row aren't swept now that it's here), then, in the background,
 * sweeps the account: files of rows this push deleted go at once, other
 * files no live row names once past their grace. Never fails the push.
 */
function photoUpkeep(app: FastifyInstance) {
  const { photos } = app.deps;
  return async (userId: string, changes: readonly SyncedChange[], startedAt: number) => {
    const rows = changes.filter((c) => c.table === 'fit_progress_photos');
    if (rows.length === 0) return;
    const named = rows.flatMap((c) => (typeof c.row?.blob_sha256 === 'string' ? [c.row.blob_sha256] : []));
    await photos
      .touch(userId, named)
      .catch((err: unknown) => app.log.error({ userId, err: fsErrorFields(err) }, 'photo touch failed'));
    const deleted = { rowIds: rows.filter((c) => c.op === 'delete').map((c) => c.id), at: startedAt };
    photos
      .sweepUser(userId, deleted)
      .catch((err: unknown) => app.log.error({ userId, err: fsErrorFields(err) }, 'photo sweep failed'));
  };
}
