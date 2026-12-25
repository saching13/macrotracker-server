# MacroTracker server

An optional, self-hosted server for [MacroTracker](https://github.com/saching13/MacroTracker). The app works fine
without it. Running one adds:

- **Several people on one server** (you, family, friends), each with their own private data.
- **Several devices per person**, with the server as the central copy. Phones stay offline-first: they keep a local
  database and sync when they can reach the server.
- **A web app** for checking in and logging from a browser _(coming in S5)_.
- **An MCP endpoint** so AI agents can log food and read your status _(S6)_.
- **A shared recipe library** across the people on the server _(S7)_.

Status: **S0 (scaffold), S1 (accounts) and S2 (sync server) are done.** The app's sync client, the web app, MCP and
sharing follow. The plan is
[`plans/plan-11-server.md`](https://github.com/saching13/MacroTracker/blob/main/plans/plan-11-server.md) in the app
repo.

## Architecture

```
 phone app ─┐                 ┌──────────────────────────── docker compose ─┐
 web app  ──┼── HTTPS ──►  api (Fastify, TypeScript)  ──►  db (Postgres 17)  │
 agents   ──┘   /v1, /macro, /oauth       │  REST + OpenAPI          │   app schema: RLS │
                              │  auth proxy              ▼                   │
                              └───────────────────►  auth (Supabase GoTrue)  │
                                                     internal only           │
                              └──────────────────────────────────────────────┘
```

- **One public surface.** Clients only ever talk to the API. GoTrue (Supabase Auth) and Postgres stay on the internal
  Docker network.
- **GoTrue handles credentials**: password hashing, sessions, rotating refresh tokens with reuse detection, invite and
  reset links. It signs access tokens with an ES256 key; the API verifies them locally against GoTrue's JWKS.
- **The API owns everything else**: devices, personal access tokens, roles, the audit log, and (later) sync, the web
  app and MCP.
- **Row-level security is a second lock.** The API connects as `mt_api`, a role that owns nothing, and every request
  runs in a transaction that sets `app.user_id`. A query that forgot its `WHERE user_id = …` still can't see someone
  else's rows. Migrations run as a separate owner role.

| Path                     | What                                                                   |
| ------------------------ | ---------------------------------------------------------------------- |
| `apps/api`               | Fastify API, migrations (`drizzle/`), admin CLI, invite/reset pages    |
| `apps/web`               | React web app (Vite, TanStack Router/Query); the API serves its build  |
| `packages/shared`        | Zod schemas, units and the TDEE engine port, shared with the web app   |
| `packages/api-client`    | Typed API client from `openapi.json` (web and mobile)                  |
| `packages/design-tokens` | Design tokens; generates the web's `tokens.css`, styles the mobile app |
| `packages/mobile-core`   | Sign-in, session and sync engine for the mobile apps                   |
| `packages/mobile-photos` | Progress photos for the mobile apps: files, uploads, screens           |
| `packages/native-ui`     | The mobile apps' native controls, colors and text styles               |
| `apps/mobile`            | Expo (React Native) fitness app; see "Mobile app"                      |
| `apps/mobile-macro`      | Expo (React Native) diary app, in progress; see its README             |
| `fixtures/engine`        | Golden vectors from the app's Dart engine (see below)                  |
| `docker/db/roles.sql`    | First-boot database roles and grants                                   |
| `compose.yaml`           | `db`, `auth`, `api` (+ a `node` toolbox for dev and tests)             |
| `openapi.json`           | Generated API description; CI fails if it is stale                     |

## Run it

Needs Docker. Node is not needed on the host.

```bash
make env                                   # writes .env with fresh random secrets (keep it safe)
make up                                    # builds and starts db + auth + api on 127.0.0.1:8080
make admin EMAIL=you@example.com NAME=You  # prints an invite link that sets your password
```

Open the link, pick a password, and you are the server's first admin. Invite others from the web app (S5) or the API:

```bash
curl -X POST localhost:8080/v1/admin/invites -H "authorization: Bearer $TOKEN" \
     -H 'content-type: application/json' -d '{"email":"partner@example.com"}'
```

No email is ever sent: invite and reset links are returned to the admin to pass on (no SMTP needed). Links last 24
hours; `POST /v1/admin/users/{id}/reset-link` makes a fresh one.

### Reaching it from your phone

The default binds to `127.0.0.1`. For a tailnet, put it behind `tailscale serve`:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8080
```

and set `PUBLIC_URL=https://<machine>.<tailnet>.ts.net` and `TRUST_PROXY=true` in `.env`, then `make up` again.
Public exposure (Cloudflare Tunnel, MCP OAuth) is a later phase.

### Behind a Cloudflare Tunnel

If cloudflared already runs in Docker, join its network instead of opening a port:

```bash
echo 'PUBLIC_URL=https://health.example.com' >> .env   # and TUNNEL_NETWORK, TRUST_PROXY (its subnet)
docker compose -f compose.yaml -f compose.tunnel.yaml up -d --build
```

Then add a public hostname to the tunnel pointing at `http://macrotracker-api:8080`.

### Configuration

All settings come from the environment (`.env`); the API refuses to start if any are invalid. See
[`.env.example`](.env.example) for the list. The ones you may change:

| Variable                       | Meaning                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `PUBLIC_URL`                   | The address people open the server at. Invite/reset links and cookie security use it.      |
| `WEB_ORIGINS`                  | Comma-separated browser origins allowed to call the API with credentials.                  |
| `TRUST_PROXY`                  | `true` (or proxy CIDRs) when behind tailscale serve / a tunnel.                            |
| `API_BIND`, `API_PORT`         | Where the API is published on the host (default `127.0.0.1:8080`).                         |
| `LOG_LEVEL`                    | `info` by default. Logs are JSON, carry `request_id`, and never include tokens or cookies. |
| `SIGNUP`                       | `invite` (default): admins invite people. `open`: anyone can create an account on the web. |
| `FITNESS_ENABLED`              | `true` (default): serve the fitness API (`/fitness/v1`). `false`: no `/fitness` routes.    |
| `PHOTOS_ENABLED`               | `true` (default): progress photo uploads and downloads. `false`: no photo routes.          |
| `PHOTO_MAX_BYTES`              | The largest photo upload (default 15 MiB), separate from the JSON body limit.              |
| `PHOTO_RATE_LIMIT_MAX`         | Photo uploads per client per minute (default 60).                                          |
| `CATALOG_MEDIA_RATE_LIMIT_MAX` | Exercise media downloads per client per minute (default 1200).                             |
| `WEBHOOKS_ENABLED`             | `true` (default): signed webhooks (`/v1/webhooks`) and their delivery worker.              |
| `WEBHOOK_ALLOW_PRIVATE`        | `true` (default): webhooks may call LAN/tailnet addresses. `false` on public servers.      |
| `WEBHOOK_SECRET_KEY`           | Encrypts stored webhook secrets (32+ chars). Default: derived from `JWT_SECRET`.           |
| `WEBHOOK_TIMEOUT_MS`           | How long a delivery waits for the receiver (default 10000, at most 30000).                 |

## API

- OpenAPI 3.1: `GET /v1/openapi.json` (also committed as [`openapi.json`](openapi.json)).
- `GET /healthz` (liveness), `GET /readyz` (database and auth reachable), `GET /v1/meta` (server identity and API
  version; the app checks it when you enter a server URL).
- Errors are always `{"error": {"code", "message", "request_id", "details?"}}`. Send `X-Request-ID` to correlate
  client and server logs; the server echoes it back.

### Signing in

| Client           | How                                                                                                                                                                                                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **App**          | `POST /v1/auth/login` with `client: "app"` returns an access token (15 min) and a refresh token. Refresh with `POST /v1/auth/refresh {refresh_token}`.                                                                                                                                               |
| **Browser**      | `client: "web"` puts the refresh token in an httpOnly, SameSite=Strict cookie scoped to `/v1/auth`. Refresh sends `x-csrf-token` equal to the `mt_csrf` cookie.                                                                                                                                      |
| **Agents / MCP** | A personal access token (`mt_pat_…`) from `POST /v1/tokens`, with scopes `mcp:read`, `mcp:write`, `mcp:destroy` (the diary) and `fitness:read`, `fitness:write`, `fitness:destroy` (workouts). Shown once, stored as a SHA-256 hash, revocable. Tokens can't manage the account or mint more tokens. |

Every login is a **device** (`GET /v1/devices`). Signing a device out (`DELETE /v1/devices/{id}`) stops its access
token immediately and refuses its refresh token. A password change or reset signs out every other device.

Accounts are **invite-only** by default, with two roles (`admin`, `member`). With `SIGNUP=open`, the web sign-in page
also offers **Create an account** (`POST /v1/auth/signup`, rate-limited like sign-in), which makes a member. The server always keeps at least one admin. Deleting
an account removes all of its data. Security events (logins, failures, tokens, admin actions) go to an audit log
(`GET /v1/admin/audit`).

### Sync

The app keeps its own database and syncs row by row (`/macro/v1/sync/*`, signed-in devices only):

- **Push** sends local changes (`insert` / `update` / `delete`, each with a client-made `change_id`). Every change gets
  its own result: `applied`, `stale` (the server has something newer; the reply carries it) or `rejected` (invalid).
  Retrying a change is harmless.
- **Pull** returns the current state of every row changed after a cursor (`since`), oldest first, in pages. Each
  account has one counter (`rev`) across all its tables.
- **Conflicts** go to the most recent edit, timed by the server's clock: replies carry `server_now`, and a push's stamps
  are shifted by the gap between the phone's clock and the server's, so a phone with a wrong clock doesn't win (or
  lose) every conflict.
- **Deletes** leave a tombstone. A later edit from another phone doesn't bring the row back; only re-creating it (undo)
  does. Nothing is ever deleted because a list was shorter.
- **Bootstrap** uploads an app's existing data when it first connects: rows the server lacks are added, and the server
  keeps its version of the rest.
- What syncs: profile, weights, body measurements, your own foods (not the built-in USDA/INDB ones), servings, recipes,
  diary, goals, programs, targets and a few per-person settings. Device settings stay on the phone, and so do
  the Flutter app's progress photos; the new app (`apps/mobile-macro`) keeps photos in the account, shared with Fitness.

### Data

For the web app and agents (`/macro/v1/*`; personal access tokens need `mcp:read` / `mcp:write` / `mcp:destroy`):

| Endpoint                                                           | What                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| `GET /macro/v1/status?today=`                                      | Trend weight, expenditure, today's totals and targets, the week, check-in |
| `GET /macro/v1/day?date=`                                          | A day's entries, totals and targets                                       |
| `POST /macro/v1/entries`, `PATCH`/`DELETE /macro/v1/entries/{id}`  | Log a food (by id and amount), a recipe, or quick-add macros              |
| `GET /macro/v1/foods/search?q=`, `/macro/v1/foods/recent`, `/{id}` | Your foods, then the USDA reference foods                                 |
| `POST /macro/v1/foods`                                             | Create a food (with servings)                                             |
| `GET`/`POST /macro/v1/weights`, `DELETE /macro/v1/weights/{id}`    | Weigh-ins (kg)                                                            |
| `GET`/`PATCH /macro/v1/profile`                                    | Profile; units                                                            |
| `GET`/`POST /macro/v1/check-in?today=`                             | Preview or accept the weekly check-in                                     |
| `GET /macro/v1/recipes`                                            | Your recipes                                                              |

- The server doesn't know your timezone, so calls pass the local date (`today`, `date`).
- Writes go through the same path as a phone's push: they get a `rev` and reach the phones on their next sync.
- An entry's macros are **snapshotted when it is logged** (or its amount changes), from the food as it is then. Later
  edits to the food never change past days.
- `status` and check-ins run the [engine](#engine) over the synced history, so they match the app.
- The **USDA reference foods** (SR Legacy, 7,793 foods per 100 g) ship in `apps/api/data` and load on first boot. They
  have the same ids as the app's copy, so a food logged on the web is the one the phone already has.

### Fitness

The workout app's backend (`/fitness/v1`; off with `FITNESS_ENABLED=false`). The plan is
[docs/fitness-server-plan.md](docs/fitness-server-plan.md). So far:

- **Sync** at `/fitness/v1/sync/*`: the same protocol as the macro app, over the `fit_*` tables (exercises, routines
  and folders, workouts with their exercises and sets, body measurements, progress photo records, schedule, settings).
  One `rev` counter covers both apps; each app's pull sees only its own tables. Everything is stored in metric (kg, m,
  s, cm); weights are totals as entered.
- **Exercise catalog**: `GET /fitness/v1/catalog`, about 900 exercises from
  [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain) with Hevy's exercise types, equipment
  and muscle groups, plus aliases (Hevy's titles among them). Cache it by its `version`: `?version=` returns
  `unchanged: true` while it still matches.
- **Exercise media**: pictures of the catalog's exercises (start and end position) from free-exercise-db (public
  domain), listed in each exercise's `media` and served by `GET /fitness/v1/catalog/media/{sha256}` to any signed-in
  caller (`cache-control: immutable`). They aren't in git or the image: fetch them once into the `fit-catalog-media`
  volume with `make catalog-media` (1,746 JPEGs, 98.7 MB, checked file by file against
  `fixtures/fitness/free-exercise-db/media-manifest.json`; run it again any time, `VERIFY=1` re-hashes). They show up
  within seconds, no restart; until then exercises simply have no pictures. Your own pictures, GIFs or videos (you
  need the rights to them): put them in `catalog-media-local/<catalog id>/<start|end|demo>.<ext>` (git-ignored; an
  optional `manifest.json` names their source and license) and run `make catalog-media-local`; they win over
  free-exercise-db's for the same exercise and role. The volume is reference data and stays out of backups (keep your
  own originals). Details: [the plan](docs/fitness-server-plan.md#exercise-media).
- **Export**: `GET /fitness/v1/export`, every fitness row as JSON (signed-in sessions only), plus `photos`: each
  stored progress photo with its size and download URL. Deleting an account removes its fitness data and photo files
  too.
- **Progress photos** (`PHOTOS_ENABLED`): the synced `fit_progress_photos` row names its image by `blob_sha256`; the
  bytes go through `PUT /fitness/v1/photos/{sha256}` (raw `image/jpeg` or `image/webp`, at most `PHOTO_MAX_BYTES`,
  its own rate limit) and come back from `GET` on the same path (`cache-control: private`). Password sessions only:
  tokens and MCP never reach photos. Files are stored as uploaded, under `PHOTOS_DIR/<user_id>/<sha256>` (the
  `fitness-photos` volume), so the server refuses an image that still carries metadata (`422 photo_metadata`: EXIF and
  its GPS, XMP, MPF, IPTC, comments) instead of changing it under a new hash; clients strip with
  `stripPhotoMetadata` from `@macrotracker/shared` (or re-encode), then hash. Upload before or after syncing the row.
  Images no live row names are removed a day after their last upload (after a photo row's deletion syncs, and
  hourly). With photos off, the rows still sync.
- **Planning**: `settings` (units, rounding step, rest time, `modules` on or off), the weekly or rotation `schedule`
  with `schedule/moves` and `schedule/next?today=`, and `routines/:id/start`: a live workout from a routine, every set
  with a target and its reason from the progression engine (`packages/shared/src/fitness/progression.ts`: `linear`,
  `greyskull`, `double`, `triple`, `time`; "+2.5 kg: hit 3×8 last time", "deload −10%: stalled 3×"), in the account's
  unit and rounding step. Idempotent by the client's workout id.
- **Gyms and plate math** (F7): `gyms` CRUD (bars, plates with counts, dumbbell runs, kettlebells and machine stacks,
  in the gym's unit) and `plates?weight=&exercise_id=` (how the gym loads a weight: "20 + 2×(20, 5)", the closest
  lighter and heavier loads). With an active gym (`settings.active_gym_id`), targets and warm-ups round to what it can
  load instead of the rounding step, and say so in the reason. Pure logic in `packages/shared/src/fitness/plates.ts`;
  MCP `plate_math` and `list_gyms`.
- **Tokens**: the data routes take personal access and OAuth tokens with `fitness:read` (reads), `fitness:write`
  (changes) and `fitness:destroy` (deletes); sync, export and imports need a password session.
- **Statistics**: exercise history, records and charts (`exercises/:id/{history,records,chart,strength-level}`),
  `records`, `stats/{overview,trend,muscles/sets,muscles/distribution,main-exercises,muscles/recovery,report}`,
  `calendar` and `summary` (training joined with the diary). Workouts come back with the PRs they set, and feed cards
  with volume and a PR count. Everything is derived from the sets on each request (records are never stored), by the
  pure functions in `packages/shared/src/fitness` (`stats.ts`, `analytics.ts`, `strength.ts`) that the apps also use
  offline. Warm-ups never count; volume is load × reps (body weight added for bodyweight exercises); e1RM is Epley's,
  for 1–12 reps; days, weeks, months and years are each workout's local date.

#### Fitness fixtures

`fixtures/fitness/stats/input.json` is a hand-made history; `expected.json` holds the statistics' outputs for it,
pinned by `packages/shared/test/fitness-golden.test.ts`. `fixtures/fitness/{progression,schedule,plates}` do the same
for the progression engine, the schedule and plate math (`fitness-plan-golden.test.ts`). After a deliberate change, regenerate the
outputs and commit the reviewed diff with the change:

```bash
make golden-fitness
```

### Shared recipe library

Everyone on a server can share recipes and add other people's to their own (`/macro/v1/library`; web: Recipes; app: Library
› Recipes › Shared; MCP: `search_shared_recipes`, `share_recipe`, `add_shared_recipe`).

- Sharing publishes a **snapshot**: the recipe with each ingredient's nutrition embedded. Sharing it again updates the
  library copy; people who already added it keep theirs.
- Adding makes your own recipe (and copies of the ingredient foods; USDA foods are reused), which syncs to your phones.
- Only foods on the server can be shared: your synced foods and the USDA foods. **INDB foods never sync, so recipes
  with them can't be shared** (the INDB data may not be redistributed).
- Owners remove their recipes; admins can remove any.

### MCP (AI agents)

`POST /macro/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server (Streamable HTTP, stateless), so an
AI agent can read your diary and log for you. Make a token in the web app (Settings › Access tokens) and add the server
to your agent, for example Claude Code:

```bash
claude mcp add --transport http macrotracker https://your-server/macro/mcp --header "Authorization: Bearer mt_pat_…"
```

| Tools                                                                                                                                          | Needs                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `get_status`, `get_day`, `daily_totals`, `list_diary`, `search_foods`, `recent_foods`, `list_recipes`, `list_weights`, `search_shared_recipes` | `mcp:read`                                            |
| `log_food`, `log_recipe`, `quick_add`, `create_food`, `log_weight`, `log_body_metric`, `update_entry`, `check_in`                              | `mcp:write`, `MCP_WRITE_ENABLED`                      |
| `delete_entry`, `delete_weight`                                                                                                                | `mcp:destroy`, `MCP_DESTROY_ENABLED` (off by default) |

- An agent only sees the tools its token and the server allow. Changes and deletes need `confirm: true`, so the agent
  asks first.
- Tools take a local date; without one, "today" is in `DEFAULT_TIMEZONE`.
- Everything goes through the same data layer as the web app: macros are snapshotted, writes get a rev, and the phones
  see them on their next sync.

`POST /fitness/mcp` is the same for workouts (with `FITNESS_ENABLED`), with its own scopes:

```bash
claude mcp add --transport http fitness https://your-server/fitness/mcp --header "Authorization: Bearer mt_pat_…"
```

| Tools                                                                                                                                                                                                               | Needs                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `search_exercises`, `get_exercise`, `list_workouts`, `get_workout`, `get_exercise_history`, `get_records`, `get_training_summary`, `get_training_nutrition`, `list_routines`, `get_routine`, `suggest_next_session` | `fitness:read`                                            |
| `log_workout`, `update_workout`, `create_exercise`, `create_routine`, `update_routine`, `log_body_measurement`, `move_session`                                                                                      | `fitness:write`, `MCP_WRITE_ENABLED`                      |
| `delete_workout`                                                                                                                                                                                                    | `fitness:destroy`, `MCP_DESTROY_ENABLED` (off by default) |

- Every change needs `confirm: true`. `log_workout` without it is a preview (exercises matched by name, weights
  converted to kg, the PRs it would set) and saves nothing; the confirming call reuses the preview's `id`, so a retry
  never logs the workout twice.
- OAuth connectors that name `resource=…/fitness/mcp` and ask for no scope get `fitness:read fitness:write`.

### Webhooks

Settings › Webhooks (or `POST /v1/webhooks`, password sessions only) sends signed POSTs to your own endpoint when
something happens:

| Event              | When                                                                         | `data`                                                     |
| ------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `workout.finished` | A workout gets an end time (or arrives finished), from the phone, web or MCP | `{workout}`: as `GET /fitness/v1/workouts/{id}` returns it |
| `pr.set`           | A finished workout set records (the same PRs the API shows)                  | `{workout_id, title, local_date, records}`                 |
| `weight.logged`    | A weigh-in is added, or its weight or date changes, by any path              | `{weight}`: `{id, date, weight_kg, source}`                |

- Imports (Hevy, Strong, FitNotes, weigh-in imports) and an app's first upload (bootstrap) raise no events, so old
  history doesn't arrive as a burst. Deletes raise none.
- `workout.finished` fires once per finish: more devices reporting the same finish, or editing the end time, send
  nothing more. A workout reopened and finished again within the few seconds before it's sent goes out once, as it
  ended up; one reopened after it was sent fires again when it's finished again (with a new `webhook-id`). A workout
  reopened or deleted before it was sent sends nothing.
- Bodies are `{id, type, created_at, data}` with the [Standard Webhooks](https://www.standardwebhooks.com) headers
  `webhook-id` (the event id: the same on every retry, so deduplicate on it), `webhook-timestamp` (Unix seconds) and
  `webhook-signature`: `v1,` + base64 of HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{body}`, keyed by the
  base64-decoded part of the secret after `whsec_`. Any Standard Webhooks library verifies it; by hand (Node):

  ```js
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const expected = 'v1,' + createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64');
  // Compare with each space-separated entry of webhook-signature (timing-safe), and reject old timestamps.
  ```

- The secret is shown once (when added and when replaced with `rotate-secret`) and kept encrypted.
- A 2xx within `WEBHOOK_TIMEOUT_MS` is a success; anything else is retried after 30 s, 2 min, 10 min, 1 h, 3 h, 8 h and
  12 h (8 attempts over about a day). Redirects aren't followed. After 3 deliveries in a row fail for good, the hook is
  turned off (shown in Settings; turning it back on resets the count). `POST /v1/webhooks/{id}/test` sends a
  `webhook.test` event at once; `GET /v1/webhooks/{id}/deliveries` lists the latest attempts (kept 14 days).
- Targets: `http` or `https`. Loopback, link-local and cloud metadata addresses are always refused, when the hook is
  saved and again at each connection. LAN and tailnet addresses (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7)
  are allowed by default so a receiver on your tailnet works; set `WEBHOOK_ALLOW_PRIVATE=false` on a server strangers
  can sign up to.

## Develop

```bash
make test          # unit tests + integration tests against throwaway Postgres + GoTrue containers
make lint          # eslint + prettier
make typecheck
make shell         # a Node 26 container with the repo mounted, on the test network
make gen-migration NAME=add_thing             # after editing apps/api/src/db/schema.ts
make gen-migration NAME=add_function CUSTOM=1 # hand-written SQL (functions, triggers, grants)
make gen-openapi   # after changing routes (also regenerates the typed client in packages/api-client)
make gen-tokens    # after changing packages/design-tokens (writes apps/web/src/tokens.css)
make web-dev       # the web app with hot reload on http://localhost:5173, against `make up`
make e2e           # Playwright against a throwaway stack (SCREENSHOTS=1 also saves a visual tour)
make test-reset    # drop the test database (needed after editing docker/db/roles.sql)
```

### Engine

`packages/shared/src/engine` is a TypeScript port of the app's adaptive TDEE engine (`lib/core/engine/`), so the
server can compute trend weight, expenditure and targets for the web app and MCP. The app writes golden vectors (12
simulated histories × 24 programs, plus the check-in schedule and partial-day rules); `packages/shared/test` must
reproduce them bit for bit. After an engine change in the app:

```bash
make golden-engine                                   # in the app repo
scripts/sync-engine-fixtures.sh ../MacroTracker      # here; then update the port until make test-unit passes
```

`.env.test` holds **test-only** secrets and is committed on purpose so CI and local tests share one setup. Never use
it for a real server.

Dependencies are installed with a 7-day minimum release age (`pnpm-workspace.yaml`) as supply-chain hygiene.

## Mobile app

`apps/mobile` is the fitness app (Expo SDK 58, React Native 0.88, Expo Router), in the same workspace: it uses
`packages/api-client` (the typed client generated from `openapi.json`), `packages/design-tokens`,
`packages/native-ui`, `packages/mobile-core` (session and sync), `packages/mobile-photos` and `packages/shared`
directly. The plan is `docs/fitness-mobile-plan.md`. Lint, type-checking and Jest run with the rest (`make lint`, `make typecheck`,
`make test-unit`).

**Development loop.** Install a development build on the phone once, then edit and save: Metro reloads the JavaScript
in about a second. Rebuild only when native dependencies or `app.config.ts` change.

```bash
make mobile-apk-dev    # Android development build, in Docker (JDK 17 + Android SDK image)
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
make mobile-dev        # Metro on :8081; phones on the LAN or tailnet connect to it
```

`make mobile-dev` advertises this machine's tailnet IPv4 (or its LAN address); set `MOBILE_HOST=…` to choose. In the
development build, pick the server it lists, or enter `http://<host>:8081`.

**Release builds.** `docs/mobile-install.md` covers them end to end: the signing key, installing (adb, Wi-Fi or
sideloading), updating, first sign-in over the tailnet, and troubleshooting.

- **Android:** `make mobile-apk` builds a signed APK in Docker. The keystore stays outside the repo and is mounted
  read-only; passwords come from the environment:
  `MT_KEYSTORE=~/keys/mt.jks MT_KEY_ALIAS=mt MT_KEYSTORE_PASSWORD=… MT_KEY_PASSWORD=… make mobile-apk`. Install it with
  `adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk`. `make mobile-apk-preview` is the
  same build signed with the public debug key, for testing only.
- **iOS:** on the Mac (iOS is the one exception to Docker-only: Xcode only runs on macOS), with Xcode and the iPhone connected:
  `pnpm install && make mobile-ios`. With a free Apple ID the app expires after 7 days; reinstall from the Mac.
- The build number is `HEAD`'s commit count (`MT_BUILD_NUMBER` overrides it); Settings › About shows the version,
  build and commit.

**End-to-end tests.** Maestro flows in `apps/mobile/.maestro` (sign-in, a routine logged and finished, airplane mode
with the app killed, editing a past workout, a schedule move, a measurement, units) run against a connected phone,
emulator or simulator with a release build installed, and a throwaway account:
`MT_E2E_SERVER=… MT_E2E_EMAIL=… MT_E2E_PASSWORD=… make mobile-e2e`. On Android, Maestro and adb run in Docker against a
USB phone, a phone or emulator reached with `ADB_CONNECT=host:port` (`make mobile-adb-pair PAIR=ip:port` pairs a phone's
wireless debugging once), or a headless emulator in Docker (`make mobile-emulator`, needs KVM). The iOS simulator needs
a Mac: `make mobile-e2e-ios` runs there, with Maestro installed on the host (part of the same iOS exception). The flows
can't run in CI here. Details in
`docs/mobile-install.md`, "End-to-end tests".

`apps/mobile/android` and `apps/mobile/ios` are generated by `expo prebuild` from `app.config.ts` and not committed.

**Plain HTTP.** The app signs in to the server URL typed on the sign-in screen, plain HTTP included. Both Android
(`usesCleartextTraffic`) and iOS (`NSAllowsArbitraryLoads`) allow cleartext to any address or hostname, since the
server URL is only known at sign-in.

## Backups

The `backup` service dumps the database every day at `BACKUP_HOUR` (UTC, default 3) into `BACKUP_DIR` (default
`./backups`), keeping `BACKUP_KEEP_DAYS` (default 14) days. A dump holds every account and all their data (the `app`
and `auth` schemas); next to it, `macrotracker-photos-<same stamp>.tar` holds the progress photo files (the
`fitness-photos` volume). Restoring a dump restores the photo archive with it. Copy both somewhere else now and then. The
exercise media volume (`fit-catalog-media`) isn't backed up: `make catalog-media` fetches it again, and
`make catalog-media-local` re-registers your own files from their directory.

```bash
make backup-now                                        # one more, now
scripts/restore.sh backups/macrotracker-<stamp>.dump   # replaces everything with that dump
make restore-drill                                     # practice on a throwaway stack (CI runs it too): checks a photo's sha256
```

Set `BACKUP_UID`/`BACKUP_GID` to your user's ids so the files are yours (they're written with mode 600), and create
`BACKUP_DIR` first.

## License

[MIT](LICENSE). `apps/api/data/usda_sr_legacy.json.gz` is from USDA FoodData Central (SR Legacy, April 2018), which is
in the public domain (CC0 1.0). The exercise catalog (`fixtures/fitness/free-exercise-db`) is from
[free-exercise-db](https://github.com/yuhonas/free-exercise-db), dedicated to the public domain (The Unlicense).
