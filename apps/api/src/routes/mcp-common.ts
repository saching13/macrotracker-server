import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import { type AuthContext, authOf } from '../plugins/auth.js';

/** A tool result holding JSON. */
export const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }],
});

/**
 * Runs a tool body; errors become tool errors the agent can read (not
 * protocol failures).
 */
export async function run(fn: () => Promise<unknown>) {
  try {
    return json(await fn());
  } catch (err) {
    if (err instanceof AppError) {
      return { isError: true, content: [{ type: 'text' as const, text: `${err.code}: ${err.message}` }] };
    }
    throw err;
  }
}

/** Where a 401 points connectors to sign in (RFC 9728): the protected-resource metadata for `path`. */
export const resourceMetadataUrl = (config: Config, path: string) =>
  `${config.PUBLIC_URL}/.well-known/oauth-protected-resource${path}`;

export interface MountOptions {
  config: Config;
  /** The endpoint paths (one server can answer at an old path too). */
  paths: readonly string[];
  /** Which of `paths` a request came in on, for the 401's metadata link. */
  pathOf: (req: FastifyRequest) => string;
  /** Scopes to name in the 401 challenge (`scope="…"`), so a connector asks for the right ones. */
  challengeScopes?: readonly string[];
  /** A fresh server for the caller; throws (an AppError) when the caller may use nothing. */
  build: (auth: AuthContext) => McpServer;
}

/**
 * Serves an MCP server over Streamable HTTP, stateless: each POST gets a
 * fresh server bound to its caller; GET and DELETE are 405 (no
 * server-initiated streams, no sessions to end). A 401 carries
 * `www-authenticate` pointing at the protected-resource metadata (MCP
 * authorization spec). Call it inside its own plugin, so the 401 hook stays
 * on these routes.
 */
export function mountMcp(app: FastifyInstance, opts: MountOptions) {
  app.addHook('onSend', async (req, reply) => {
    if (reply.statusCode === 401) {
      const scope = opts.challengeScopes?.length ? `, scope="${opts.challengeScopes.join(' ')}"` : '';
      reply.header(
        'www-authenticate',
        `Bearer resource_metadata="${resourceMetadataUrl(opts.config, opts.pathOf(req))}"${scope}`,
      );
    }
  });

  const handle = async (req: FastifyRequest, reply: FastifyReply) => {
    const server = opts.build(authOf(req));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  };
  for (const url of opts.paths) {
    app.post(url, { preHandler: app.requireAuth(), schema: { hide: true } }, handle);
  }

  for (const method of ['GET', 'DELETE'] as const) {
    for (const url of opts.paths)
      app.route({
        method,
        url,
        schema: { hide: true },
        handler: async (req, reply) =>
          reply
            .status(405)
            .header('allow', 'POST')
            .send({ error: { code: 'method_not_allowed', message: 'Use POST', request_id: req.id } }),
      });
  }
}
