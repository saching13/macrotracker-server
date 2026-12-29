# CLAUDE.md

Guidance for working in this repo. The product plan is `plans/plan-11-server.md` in the app repo
(github.com/saching13/MacroTracker); phases S0–S8 with exit criteria. Finish a phase's exit criteria before starting
the next.

## Environment

Docker only — never run `node`/`pnpm` on the host. Use `make` (see the Makefile header). Tool commands run in the
`node` service of the `mt-test` compose project (`docker compose -p mt-test --env-file .env.test run --rm node …`),
which sits on the same network as the test `db` and `auth`.

Every make target that can run in Docker does. The one exception is **iOS**, because Xcode and the simulator only run on
macOS: `make mobile-ios` / `macro-ios` and `make mobile-e2e-ios` / `macro-e2e-ios` (Maestro against the simulator) run
on the Mac host. Android builds run in Docker (`docker/mobile-android`, `make mobile-apk-dev` / `make mobile-apk`),
Metro in the `node` service (`make mobile-dev`), and Android end-to-end tests in Docker too (`docker/maestro`, `make
mobile-e2e`, reaching the phone over USB or `ADB_CONNECT`; `make macro-e2e` for the MacroTracker app; `make mobile-emulator` for a headless
emulator with KVM).

## Invariants

- **Clients only talk to the API.** GoTrue and Postgres are internal. New auth flows go through `services/gotrue.ts`.
- **Every data query runs inside `withContext(db, rlsFor(auth), …)`.** Row-level security is defense in depth, not the
  only check: still filter by `user_id` in queries. New user-data tables get `enableRLS()` and a policy keyed on
  `currentUserId` (see `db/schema.ts`).
- **Schema changes are migrations.** Edit `db/schema.ts`, then `make gen-migration NAME=…`. Things drizzle-kit can't
  express (FKs into `auth`, triggers, security-definer functions, grants) go in a `CUSTOM=1` migration. Never edit an
  applied migration.
- **Validate at the boundary with zod**; request/response schemas live in `packages/shared` so the web app reuses them.
  Every route declares its response schemas (they are the serializer and the OpenAPI doc). Run `make gen-openapi`
  after route changes; CI fails on a stale `openapi.json`.
- **Errors** are `AppError`s (`errors.ts`) → `{error: {code, message, request_id}}`. Never leak internals.
- **Secrets never reach logs** (pino redacts auth headers and cookies; don't log bodies). Tokens are stored hashed.
- **Personal access tokens can't do account management** (`sessionOnly`). Add a scope only when the endpoints that
  check it ship.
- **Audit** security-relevant actions with `audit()`.
- **Synced tables mirror the app's Drift tables** column for column (`db/schema.ts`), keyed `(user_id, id)`, with no
  foreign keys between them. Row shapes live in `packages/shared/src/sync/rows.ts`; a column added later must be
  `.optional()` there so older apps don't wipe it. Bump `SYNC_SCHEMA` when the app's schema version changes. Every
  write to a synced table (sync, and later web/MCP) goes through `services/sync.ts` so it takes the account's next
  `rev` under the counter lock; never write those tables directly. Server-side writes (web, MCP) use
  `SyncService.write`, from `services/data.ts`; reads there filter tombstones with `live()`. A write that depends on
  what's stored (children to replace, ids to check) uses `SyncService.writeWith`, which runs its reads and writes in
  one transaction under the counter lock (`services/fitness-data.ts` does this for every write). Synced tables belong to
  one sync domain (`MACRO_SYNC` in `packages/shared/src/sync/domain.ts`, `SYNC_DOMAINS` in `services/sync.ts`), served
  at `/{domain}/v1/sync/*`; each domain has its own `SYNC_SCHEMA`, and all share the account's one `rev`. The
  nutrition API also answers at its addresses from before `/macro` (`legacyMacroRoutes` in `app.ts`), because the
  Flutter app syncs there: never remove them while it's in use.
- **Diary entries snapshot their macros** when logged or re-measured (`foodMacros` / `recipeMacros` in
  `packages/shared/src/diary.ts`), never recomputed later. The server doesn't know the user's timezone: data calls take
  the local date.
- **`packages/shared/src/engine` mirrors the app's Dart engine** operation for operation; never "improve" it here.
  Engine changes start in the app (`make golden-engine` there), then `scripts/sync-engine-fixtures.sh`, then the port.
  The engine stays pure: no I/O, no database, no clock (pass `today` in).
- **`packages/shared/src/foods` mirrors the Flutter app's food rules** (search order, regions, servings, Open Food Facts
  parsing), pure and without requests. `fixtures/foods/{search,rules}.json` are that app's own answers to `inputs.json`:
  add cases there and rerun `scripts/gen-food-fixtures.sh`. Deliberate differences are listed in the tests.
- **`packages/shared/src/plan` mirrors the Flutter app's goal, program, check-in and setup rules**, pure like the engine.
  `fixtures/plan/plan_vectors.json` is that app's own answers: change `scripts/plan_fixtures_test.dart` and rerun
  `scripts/gen-plan-fixtures.sh`. The phone app works out nothing from an account before its first full sync.
- **All unit conversions go through `packages/shared/src/units.ts`** (port of the app's `UnitConverter`).
- **`fixtures/sync/wire_rows.json` is the app's real upload** (app `test/sync/wire_rows_test.dart`); `wire-rows.test.ts`
  checks every row validates with no column dropped. Refresh it with `scripts/sync-engine-fixtures.sh` whenever the
  app's synced tables change.
- **Reference foods (USDA, INDB) never reach the server.** INDB may not be redistributed.
- **The web app follows the same design as the mobile app** (Apple's Human Interface Guidelines; spec:
  `docs/superpowers/specs/2026-12-22-web-design.md`). It has two areas that never list each
  other's pages: `/macro` (nutrition only) and `/fitness` (fitness only), defined in `apps/web/src/shell.tsx`; the link
  between them is a row in Settings, and Settings and Sign Out are in the profile menu. Pages are built from the parts
  in `apps/web/src/ui` (named as in the kit, styles in `ui/ui.css`); a page's own CSS sits beside it and is global, so prefix
  its class names. Pages that edit use `Editor` or `useUnsaved`, and read what they edit again on opening (`readNow`). Colors
  come from `packages/design-tokens` (`make gen-tokens`): blue text is `--tint-text`, or `--tint-on-fill` on gray; filled
  buttons are `--tint-fill`, at most one a page. A new address also goes in `WEB_PAGES` (`apps/api/src/routes/web.ts`), and
  an old one keeps working through a redirect. Every page is in `e2e/a11y.spec.ts`. It talks to the API only through
  the shared generated client (`@macrotracker/api-client`, wrapped for the cookie session in
  `apps/web/src/api/client.ts`; `make gen-openapi`). Plain HTTP must keep working (tailnet): no secure-context-only
  browser APIs, no `upgrade-insecure-requests` without HTTPS.
- **The mobile app follows Apple's Human Interface Guidelines**, on iOS and Android, through `packages/native-ui`: the
  system's controls, colors, text styles and symbols (spec: `docs/superpowers/specs/2026-12-21-ios-native-ui-design.md`).
  The kit has no routes, no data access and nothing named
  after fitness (the MacroTracker app will share it); it, not the screens, checks `Platform.OS`. System blue is the only
  accent: use `tintText` for blue text and `tintFill` for filled buttons, which have the contrast `tint` lacks. Leave
  `headerStyle` unset on iOS, or the header loses the system's glass. Buttons, menu items and section headers use title
  case. Unit tests replace system menus and segmented controls with the stand-ins in `apps/mobile/jest/`, so check their
  layout on a simulator. A screen every tab can open goes in `app/(tabs)/(workout,history,exercises,progress)/`.
  A workout's exercise and set menus come from `src/workout/ui/workout-menus.ts`, for the live workout and a past one
  alike. Whatever leaves the live screen while it stays in progress must flush what's being typed (`ScreenEdits`).
  Editors are root modals with Cancel and Save (`useUnsavedChanges`, `useEditorFields`). A scroll view that moves for the
  keyboard uses `useKeyboardRoom`, or one under a sheet moves too. Look up an exercise already in a routine or workout in
  `snap.exercises` (archived ones too); `snap.library` is only for choosing one.
- **`packages/mobile-core` is the mobile apps' session, sign-in form and sync engine**, generic over a sync domain, with
  no routes and nothing about one app. Each app passes in its own parts (storage prefix, name, database, `LocalDomain`,
  held work) from thin modules like `apps/mobile/src/session.tsx` and `src/sync/*`; screens import those. Find rows by
  `def.keyColumn(table)`, never `id` (`app_meta` is keyed by `key`). Fitness's prefix (`mt`), database (`fitness.db`)
  and applied migrations never change, or installed phones lose their session and unsynced data. Changing a table in
  `src/db/sync-tables.ts` is a migration in every app. Tests: `apps/mobile/__tests__/mobile-core`, on a toy domain.
  Changing servers is all or nothing, also when the app is killed: only `openSession`, then `useServerChange()`'s `look`
  and `adopt`; every change to the stored session runs through `inTurn` (`session.tsx`).
- **`packages/mobile-photos` is both phone apps' progress photos**: no routes and nothing about one app. Each app passes
  in a `PhotoSource`, and its screens rows, dates and links as props. Only `/share` may import `react-native-view-shot`.
  Fitness's `device_kv`, `photos.uploads` and `photos/` folder never change. Tests: `apps/mobile/__tests__/{photos,mobile-photos}`.
- **The MacroTracker phone app has two databases**: `macro.db` (the diary) and `photos.db`, a second, optional sync of
  only Fitness's photo rows (`PHOTO_SYNC`), which works with servers that don't know `sync/pull?tables=`. Photos not on
  the server yet block another account and count in what a reset loses (`src/photos/stores.ts`); clear `photos.db` only
  with `clearPhotos`. `src/move` only ever reads the old app's folder, whose photos have no other copy: nothing may
  suggest deleting that app.
- **`packages/shared/src/{body,insights}` follow the old app's rules** (`fixtures/body`, `scripts/gen-body-fixtures.sh`).
- **The MacroTracker phone app's Apple Health / Health Connect sync** (`apps/mobile-macro/src/health`) compares the diary
  with the phone-only `health_records` and never queues; it runs only while the account is whole, and only ever changes
  records this app wrote. HealthKit exists only in a build with `MT_HEALTH=1` (`make macro-ios`): without it, as on
  SideStore, nothing in the build may mention Health. Its backup files must stay readable by the old Flutter app
  (`packages/shared/src/backup`). Local native modules are in `apps/mobile-macro/modules`.
- **MCP tools (`routes/mcp.ts`, `routes/fitness-mcp.ts`) are thin wrappers over `DataService`** (fitness:
  `FitnessDataService` / `FitnessStatsService`), never their own queries or writes. A tool is registered only when the
  caller's scopes (`mcp:*` for the diary, `fitness:*` for fitness) and the `MCP_*_ENABLED` flags allow it; anything that
  changes or deletes takes `confirm: true` (fitness: every write; `log_workout` previews without it). Tool errors are
  `AppError`s returned as tool results, not protocol failures. Both servers mount through `routes/mcp-common.ts`
  (stateless Streamable HTTP, a 401 pointing at their own protected-resource metadata).
- **Fitness (`/fitness/v1`, plan: `docs/fitness-server-plan.md`)** is its own sync domain (`FITNESS_SYNC` in
  `packages/shared/src/sync/fitness-rows.ts`, `FITNESS_DOMAIN`; schema `FITNESS_SYNC_SCHEMA`), served only when
  `FITNESS_ENABLED`. Its `fit_*` tables follow every synced-table rule above: the mobile app's SQLite tables mirror
  them column for column, writes go through `services/sync.ts` (server-side ones via `SyncService.write` from
  `services/fitness-data.ts`), and later columns are `.optional()`. Fitness rows travel as Drizzle objects (booleans,
  JSON arrays and objects), not the Dart app's 0/1 and JSON text. `fit_catalog` is reference data (not synced), changed
  only by a new seed migration from `fixtures/fitness/free-exercise-db` (`apps/api/scripts/gen-fit-catalog.ts`).
- **Fitness REST (`routes/fitness/*`) is thin over `FitnessDataService`**, which stores nested routines and workouts
  as flat synced rows and serves them nested. A create with an existing id replaces it (never a duplicate), and a
  replace deletes the children it no longer lists. A `fit_exercises` row whose id is a catalog id is the account's
  override of that catalog exercise; deleting an exercise archives it. Body measurements are one per date over REST
  (readers take a date's most recently changed row; a REST write folds the others in). Fitness data routes take
  sessions and tokens with `fitness:read` (GET) / `fitness:write` (POST, PUT, PATCH) / `fitness:destroy` (DELETE), via
  `fitnessGuards` in `routes/fitness/common.ts`; sync, export and imports stay session-only (`fitnessAuth(app)`).
- **`packages/shared/src/fitness` is shared by the server, web and mobile apps.** It stays pure (no I/O, no clock, no
  React or Node APIs) so it runs in all three. A behavior change updates its golden fixtures in the same commit
  (`make golden-fitness`: statistics, `progression.ts` and `schedule.ts`). The server plans sessions with the same
  `progressionTargets` the phone uses as its `TargetFn`; targets are snapshotted on the workout's sets
  (`target_weight_kg`, `target_reps`, `target_reason`), like diary macros.
- **Fitness units:** stored metric (`weight_kg`, `distance_m`, `duration_s`, `*_cm`). Weights are totals as entered (no
  per-hand or per-side doubling). Conversions go through `units.ts` (mass units are `kg` / `lb`, as there). Stats
  bucket by the workout's `local_date`, never UTC; `started_at` / `ended_at` are for duration and recovery.
- **Progress photos never reach logs or MCP**, and EXIF is always stripped by the client before upload: the server never changes the bytes (the row's `blob_sha256` must match the file) and refuses an image that still carries metadata (`stripPhotoMetadata` in `packages/shared/src/fitness/photo.ts`). Photo routes are password-session only.
- Free and self-hostable only: no paid services, no SMTP requirement.

## Testing

- `test/unit`: no database; `buildApp` with a fake `Database`.
- `test/int`: real Postgres + GoTrue. Use `helpers.ts` (`createUser`, `session`, `owner` pool for arranging data).
  Every new user-data table gets an RLS isolation test in `rls.test.ts`. A new `fit_*` table needs a sample row in
  `test/fixtures/fitness-rows.ts`; the RLS, sync, export and deletion tests iterate `FITNESS_TABLES`.
- `sync-convergence.test.ts` is the sync protocol's safety net: seeded random edits on three devices must converge.
  Run a failing seed alone to debug it; don't loosen the assertions.
- American English in code, comments and docs.
