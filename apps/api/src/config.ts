import { z } from 'zod';

const list = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.url(),
  /** Owner credentials; when set, migrations run on boot. */
  MIGRATION_DATABASE_URL: z.url().optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(10),

  GOTRUE_URL: z.url(),
  /** HS256 secret GoTrue accepts for service-role (admin) calls. */
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().default('macrotracker-auth'),

  PUBLIC_URL: z.url().transform((u) => u.replace(/\/+$/, '')),
  WEB_ORIGINS: list,
  /** `true`, or a comma-separated list of proxy addresses/CIDRs to trust for X-Forwarded-For. */
  TRUST_PROXY: z.string().optional(),

  BODY_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .default(5 * 1024 * 1024),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  /** The largest fitness CSV import (a Strong, FitNotes or Hevy export), beyond BODY_LIMIT_BYTES. */
  IMPORT_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .default(32 * 1024 * 1024),

  /** The fitness API (/fitness/v1: sync, catalog, export). Off: no /fitness routes at all. */
  FITNESS_ENABLED: flag(true),
  /**
   * Progress photo uploads and downloads (`/fitness/v1/photos/{sha256}`). Off: no photo routes; the
   * synced `fit_progress_photos` rows still sync, and stored files are still removed with their rows.
   */
  PHOTOS_ENABLED: flag(true),
  /** Where photo files live (a Docker volume in compose): `<dir>/<user_id>/<sha256>`. */
  PHOTOS_DIR: z.string().min(1).default('/data/fitness-photos'),
  /** The largest photo upload, separate from BODY_LIMIT_BYTES. */
  PHOTO_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .default(15 * 1024 * 1024),
  /** Photo uploads per client per minute: their own limit, in place of RATE_LIMIT_MAX. */
  PHOTO_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(60),
  /**
   * Exercise media files (a Docker volume in compose, filled by `make catalog-media` and `make
   * catalog-media-local`): `<dir>/sha256/<sha256>` plus `<dir>/local.json`. Missing or empty: the
   * catalog simply has no pictures.
   */
  CATALOG_MEDIA_DIR: z.string().min(1).default('/data/catalog-media'),
  /** How often the catalog looks at CATALOG_MEDIA_DIR again for new files (ms). */
  CATALOG_MEDIA_RECHECK_MS: z.coerce.number().int().min(0).default(10_000),
  /** Catalog media downloads per client per minute (a picker shows many thumbnails), in place of RATE_LIMIT_MAX. */
  CATALOG_MEDIA_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(1200),
  /** The MCP endpoint (/macro/mcp; /mcp still works) for AI agents, with personal access tokens. */
  MCP_ENABLED: flag(true),
  /** Lets agents log and edit (tokens also need mcp:write). */
  MCP_WRITE_ENABLED: flag(true),
  /** Lets agents delete (tokens also need mcp:destroy, and every call confirms). */
  MCP_DESTROY_ENABLED: flag(false),
  /** "Today" for agents that don't say which day they mean (IANA name). */
  DEFAULT_TIMEZONE: z
    .string()
    .default('UTC')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'not an IANA timezone'),
  /** Signed webhooks (`/v1/webhooks`, session only) and their delivery worker. */
  WEBHOOKS_ENABLED: flag(true),
  /**
   * Let webhooks call private addresses: the LAN (10/8, 172.16/12,
   * 192.168/16), a tailnet (100.64/10), IPv6 ULAs. On by default for
   * self-hosting; turn off on a server strangers can sign up to. Loopback,
   * link-local and cloud metadata addresses are always refused.
   */
  WEBHOOK_ALLOW_PRIVATE: flag(true),
  /**
   * Key material (32+ characters) for encrypting stored webhook signing
   * secrets. Defaults to a key derived from JWT_SECRET; changing either
   * makes stored secrets unreadable (rotate them).
   */
  WEBHOOK_SECRET_KEY: z.string().min(32).optional(),
  /**
   * How long a delivery waits for the receiver's response. At most 30 s,
   * well under the worker's lease on a delivery (services/webhooks.ts).
   */
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30_000).default(10_000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
  /** Session refreshes per address per minute (every page load refreshes). */
  REFRESH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(60),
  /**
   * Who can create an account. `invite` (default): only admins, by invite
   * link. `open`: anyone who can reach the server can sign up from the web
   * app (`POST /v1/auth/signup`) as a member.
   */
  SIGNUP: z.enum(['invite', 'open']).default('invite'),
});

export type Config = z.infer<typeof configSchema>;

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export function trustProxySetting(value: string | undefined): boolean | string {
  if (!value || value === 'false') return false;
  if (value === 'true') return true;
  return value;
}
