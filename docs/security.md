# Security review

Reviewed 2026-11-03 before exposing a server publicly (plan-11 S8). Re-read this when adding an endpoint, a table or a
way in.

## What's protected, from whom

A server holds a few people's food diaries, weights and body measurements: personal health data. The threats are
someone on the internet, another account on the same server, a leaked token, and a stolen backup.

## Ways in

| Path                                                     | Who                                    | Controls                                                                                                                                                                                                       |
| -------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/v1/auth/*`                                             | anyone                                 | Invite-only accounts; GoTrue password hashing; 20 tries/min per address here plus GoTrue's own limits; refresh tokens rotate with reuse detection; generic errors (no account enumeration).                    |
| `/v1/me`, `/v1/devices`, `/v1/tokens`, `/v1/connections` | signed-in sessions                     | The account itself. Changes (`PATCH /v1/me`, devices, tokens, connections) need a password session (`sessionOnly`); tokens can only read `GET /v1/me`.                                                         |
| `/macro/v1/*` data, sync, library                        | signed-in sessions, tokens with scopes | Access tokens verified locally against GoTrue's JWKS (ES256); devices can be signed out at once; tokens are scoped (`mcp:read` / `mcp:write` / `mcp:destroy`) and can't manage the account.                    |
| `/v1/admin/*`                                            | admins                                 | Admin role and a password session (no tokens); every action audited. Reachable wherever the server is (see _Choices_).                                                                                         |
| `/macro/mcp`                                             | tokens (or sessions)                   | Same scopes, plus `MCP_*_ENABLED`; tools that change or delete need `confirm: true`.                                                                                                                           |
| `/fitness/v1/*` data                                     | signed-in sessions, tokens with scopes | `fitness:read` / `fitness:write` / `fitness:destroy` (the diary's `mcp:*` scopes don't reach it); sync, export and imports need a password session. Off with `FITNESS_ENABLED=false`.                          |
| `/fitness/v1/photos/*`                                   | password sessions                      | Each account's own files only (the path is built from the caller's id and a validated hash); no tokens, so agents never get photos; `PHOTO_MAX_BYTES` and its own rate limit; off with `PHOTOS_ENABLED=false`. |
| `/fitness/mcp`                                           | tokens (or sessions)                   | `fitness:*` scopes, plus `MCP_*_ENABLED` and `FITNESS_ENABLED`; every change needs `confirm: true`; photos never reach it.                                                                                     |
| `/v1/webhooks`                                           | password sessions                      | Account management: no tokens or agents (`sessionOnly`); each change audited (`webhook.*`, host only, never the URL or secret); up to 25 hooks per account; off with `WEBHOOKS_ENABLED=false`.                 |
| `/oauth/*`                                               | anyone (MCP connectors)                | OAuth 2.1 authorization server shared by every MCP server: PKCE (S256) only; people approve on the consent page with their password; rate-limited like sign-in.                                                |
| Web app, invite pages                                    | anyone                                 | Static files only (no wildcard routes); CSP `'self'`, frame-ancestors none; HSTS over HTTPS.                                                                                                                   |

## Isolation between accounts

- Every query filters by the caller, and Postgres row-level security enforces it again: the API connects as `mt_api`,
  which owns nothing, inside a transaction that sets `app.user_id`. `test/int/rls.test.ts` and `library.test.ts` prove
  another account can't read or change rows.
- Reference foods are read-only to the API (RLS allows only `select`). The shared library is readable by every account
  and writable only by its owner (admins may delete).
- Writes from the web and agents go through the same validation as a phone's push (zod schemas per synced table).

## Data handling

- Secrets live in `.env` (mode 600) or Docker secrets; tokens and refresh tokens are stored hashed; logs redact
  authorization headers and cookies and never include bodies.
- The browser keeps its access token in memory only; the refresh token is an httpOnly, SameSite=Strict cookie (Secure
  over HTTPS) scoped to `/v1/auth`, with a double-submit CSRF token.
- Backups (`backups/`) contain every account, progress photos included; files are mode 600. Keep copies somewhere
  equally private.
- Progress photos are files on the `fitness-photos` volume (`<user_id>/<sha256>`), served only to their owner with
  `cache-control: private`, never to tokens, MCP or logs. Uploads carrying metadata (EXIF with GPS, XMP, MPF, IPTC,
  comments, trailing data) are refused, so stored images have none; the format is checked by magic bytes. Photo
  routes authenticate before reading the body. A deleted photo's file goes when its tombstone syncs; other files no
  live row names are swept a week after their last upload; deleting an account removes its folder at once.
- Outbound requests: GoTrue, the Hevy API (an import, with the key the person types, never stored), and webhooks.
  Webhooks are the SSRF surface: only `http`/`https`, no credentials in the URL, redirects not followed, the response
  body discarded (a delivery log shows only the status code or an error code), 10 s timeout. Loopback (127/8, ::1),
  link-local and metadata (169.254/16, fe80::/10, 100.100.100.200, fd00:ec2::254), unspecified, multicast and reserved
  addresses are always refused, when a hook is saved and again for every address the host resolves to as the
  delivery connects (so DNS can't be re-pointed after the check). Private ranges are allowed by default; see _Choices_.
- Webhook signing secrets must be readable to sign, so they're stored AES-256-GCM encrypted (bound to the hook's id)
  with a key derived by HKDF from `WEBHOOK_SECRET_KEY`, or from `JWT_SECRET` when that isn't set; a database dump
  alone doesn't reveal them. They're shown once. Delivery logs and audit entries carry ids, the event type, the status
  and an error code: never the secret, the signature, the body or the URL (it may carry a receiver's token).
- INDB data never reaches the server, so it can't be redistributed through it.

## Findings

| #   | Finding                                                                                                                                                                               | Severity           | Status                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Helmet's default CSP sent `upgrade-insecure-requests`, breaking the web app over plain HTTP (tailnet).                                                                                | Low (availability) | Fixed: only over HTTPS.                                                                                                                                                    |
| 2   | The web app used `crypto.randomUUID`, missing outside secure contexts.                                                                                                                | Low (availability) | Fixed.                                                                                                                                                                     |
| 3   | Rate limits keyed on cloudflared's address behind the tunnel.                                                                                                                         | Medium             | Fixed: `TRUST_PROXY` is the tunnel network's subnet, so the client address (rightmost untrusted) is used.                                                                  |
| 4   | `pnpm audit`: moderate advisories in `glob` (via `@fastify/static`, which only lists our own files at startup), `minimatch` and `esbuild` (dev tooling). Not reachable from requests. | Low                | Accepted until the patched versions pass the 7-day release-age rule; Dependabot will propose them. CI now fails on high or critical advisories in production dependencies. |
| 5   | Admin routes are reachable through a public tunnel (plan-11 hoped to keep them tailnet-only).                                                                                         | Low                | Accepted: they need an admin's password session, are rate-limited and audited. Revisit with an `ADMIN_NETWORKS` allowlist if more people join.                             |
| 6   | The app accepts `http://` servers, which would send a password unencrypted on the open internet.                                                                                      | Low                | Accepted for tailnet/LAN use; the app assumes `https://` when no scheme is typed.                                                                                          |

## Choices

- Sign-up is closed by default; accounts come only from admin invites (links shown to the admin, never emailed).
  `SIGNUP=open` lets anyone who reaches the server create a member account (no email check, no SMTP). It's
  rate-limited like sign-in and audited (`auth.signup`). Each account sees only its own data, but on a public server
  anyone can make accounts and store data, so turn it on knowingly.
- Deleting an account deletes all its data (cascades), including what it shared to the library.
- MCP deletes are off by default (`MCP_DESTROY_ENABLED=false`).
- Webhooks may call private addresses (`WEBHOOK_ALLOW_PRIVATE=true`, the default), because a self-hosted receiver
  usually lives on the LAN or tailnet. That lets any account make the server send a fixed, signed JSON body to an
  internal address and learn its status code (a blind SSRF, e.g. to the Docker network's `auth` service). With
  invite-only accounts that's acceptable; on a server with `SIGNUP=open` or people you don't trust, set it to `false`
  and use public receivers.
