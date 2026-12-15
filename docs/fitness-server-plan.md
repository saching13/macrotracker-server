# Fitness server plan: `/fitness` API, web and MCP

This is the server half of the Hevy replacement: the API, the web pages and MCP. The mobile app has its own plan in [fitness-mobile-plan.md](fitness-mobile-plan.md). The server and the mobile app share one TypeScript codebase for schemas, the API client and the training logic (`packages/shared`, `packages/api-client`).

## Context

The server now groups the nutrition API under `/macro`. The user is building their own workout app to replace Hevy, and `/fitness` is its backend. Three clients will use it: the new mobile app (offline-first, using sync), the existing web app, and MCP for Claude.

This plan draws on two references:

- **Hevy's public API** and its MCP. These set the data model and the feature bar.
- **openGym**, an AGPL self-hosted tracker. We take ideas from it, not code or media: AGPL code would bind our server, and its media is licensed for openGym only. The ideas we adopted are listed in "Ideas adopted from openGym".

Advantages over Hevy:

- You own the data.
- Writes are idempotent. Hevy's create calls duplicate on retry.
- Sync uses cursors instead of `page` and `pageSize ≤ 10`.
- No caps like Hevy's 4 routines or 7 custom exercises on free accounts.
- Training can be joined with the macro diary, for example calories and protein on training days.

## What Hevy does, and what we keep

| Hevy concept                       | Hevy shape                                                                                                                                                                                                                       | Ours                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Exercise template                  | `type` (8 kinds: weight_reps, reps_only, bodyweight_reps, bodyweight_assisted_reps, duration, weight_duration, distance_duration, short_distance_weight), `equipment` (9), primary and secondary muscle (20 values), `is_custom` | Same enums, so a Hevy import is lossless. The catalog plus custom exercises.                                            |
| Workout                            | title, description, routine_id, start and end times, nested exercises, then sets                                                                                                                                                 | Same, stored as flat rows (sync is row-based) and served nested over REST and MCP                                       |
| Set                                | index, type (normal, warmup, dropset, failure), weight_kg, reps, distance_m, duration_s, rpe (6–10 in half steps), custom_metric                                                                                                 | Same, plus `rir`, `completed_at`, and a `rest_pause` set type. Export to Hevy maps `rest_pause` to `normal`.            |
| Superset                           | `superset_id` on each exercise                                                                                                                                                                                                   | `superset_group`                                                                                                        |
| Routine and folder                 | routine sets carry `rep_range{start,end}` and `rest_seconds`                                                                                                                                                                     | Same, plus a progression rule (from openGym)                                                                            |
| Body measurement                   | one per date: weight, bf%, lean mass, 15 circumferences                                                                                                                                                                          | Circumferences live in fitness. **Weight stays in the existing macro `weights` table**, so there's one source of truth. |
| Incremental sync                   | `/workouts/events?since=`                                                                                                                                                                                                        | The existing rev-based `SyncService`, which is stronger                                                                 |
| Exercise history, training summary | derived                                                                                                                                                                                                                          | Derived on the server: PRs, e1RM, volume per muscle, streaks                                                            |

## Data model: synced tables keyed `(user_id, id)`

All tables follow the existing rules:

- `enableRLS` with a `currentUserId` policy and no FKs between tables.
- Soft-delete tombstones.
- Row shapes in `packages/shared/src/sync/fitness-rows.ts`.
- Writes go only through `services/sync.ts`.

The mobile app's local SQLite tables (Drizzle on `expo-sqlite`) mirror these column for column, generated from the same row schemas.

| Table                     | Columns                                                                                                                                                                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fit_exercises`           | id, title, type, equipment, primary_muscle, secondary_muscles[], aliases[], notes, pinned_note? (shown on the exercise every session, for example "seat at 4"), warmup_scheme? (overrides the default), source (`custom` / `hevy` / `strong` / `fitnotes`), catalog_id?, archived. Holds user-owned exercises and overrides only.                |
| `fit_routine_folders`     | id, title, position                                                                                                                                                                                                                                                                                                                              |
| `fit_routines`            | id, folder_id?, title, notes, position                                                                                                                                                                                                                                                                                                           |
| `fit_routine_exercises`   | id, routine_id, exercise_id, alternates[] (backup exercise ids), position, superset_group?, rest_seconds?, notes, progression (json: rule, increment and its unit (`kg` / `lb` / `s`), stall count, deload %; see "Progression engine")                                                                                                          |
| `fit_routine_sets`        | id, routine_exercise_id, position, type, reps_min/max, weight_kg, duration_s, distance_m, rpe_target, rir_target                                                                                                                                                                                                                                 |
| `fit_workouts`            | id, routine_id?, schedule_slot?, title, notes, started_at, ended_at, local_date                                                                                                                                                                                                                                                                  |
| `fit_workout_exercises`   | id, workout_id, exercise_id, exercise_title (a snapshot, like diary macros), substituted_for? (the planned exercise when a backup was used), position, superset_group?, notes                                                                                                                                                                    |
| `fit_workout_sets`        | id, workout_exercise_id, position, type, weight_kg, reps, duration_s, distance_m, rpe, rir, custom_metric, completed_at, target_weight_kg?, target_reps?, target_reason? (why the progression engine picked the target)                                                                                                                          |
| `fit_body_measurements`   | id, date, bf_percent, lean_mass_kg, neck … calves (cm)                                                                                                                                                                                                                                                                                           |
| `fit_progress_photos`     | id, date, pose (`front` / `side` / `back` / `other`), blob_sha256, width, height, content_type, note. The row syncs; the image bytes go through a separate upload endpoint.                                                                                                                                                                      |
| `fit_schedule` (F5)       | id, mode (`weekly` / `rotation`), week_start (`mon` / `sun`), slots json (weekday or rotation order → routine_id), active                                                                                                                                                                                                                        |
| `fit_schedule_moves` (F5) | id, from_date, to_date: moves one session to another day without changing the plan                                                                                                                                                                                                                                                               |
| `fit_gyms` (F7)           | id, name, unit (`kg` / `lb`), bars json [{name, weight, exercise_ids}], plates json [{weight, unit, count}], dumbbells json [{min, max, step}], kettlebells json [weight], machines json [{id, name, stack [pins], range {min, max, step}?, add_ons [weight], exercise_ids}], notes. Weights in the gym's unit (see "Gyms and plate math (F7)"). |
| `fit_settings`            | id (one row per user), modules json (`cardio`, `body`, `photos`, `progression`, … on or off), units: weight (`kg` / `lb`, the names `units.ts` uses), distance (`km` / `mi`), length (`cm` / `in`); weight rounding step (default 2.5 kg or 5 lb), default warm-up scheme, body-weight goal range, default_rest_seconds                          |

**Records are never stored.** PRs are always derived from the sets, so editing or deleting a past workout recalculates them and they can't go stale.

**Units.** Everything is stored in metric (kg, m, cm) as doubles and shown in the user's units, so 172.18 lbs comes back exactly. Unit-sensitive logic works in the user's unit:

- A progression increment is stored with its unit, so a lbs user gets +5 lb, not +2.5 kg (5.51 lb).
- Targets round to the user's weight rounding step in their unit: 2.5 kg, 5 lb, or, with an active gym, what that gym can load (F7).
- All conversions go through `packages/shared/src/units.ts`.

**Weights are totals, like Hevy.** For dumbbells and one-sided exercises, the weight entered is counted once, as entered, with no per-hand or per-side doubling. Reps are the reps entered. This keeps imported Hevy history, volume and PRs identical to what Hevy showed.

**The "Previous" column** is derived, not stored. For each set it shows the same set position from the last completed workout containing that exercise, as "80 kg × 8", or "–" if there's none. Positions are counted per set type, so warm-ups line up with warm-ups. It's computed by `stats.ts` from the local database, so it works offline, and the API returns it on workout GET and `routines/:id/start`.

**Warm-up calculator** (`packages/shared/src/fitness/warmup.ts`, pure). From the first working set's weight and a scheme (default: bar × 10, 40% × 5, 60% × 3, 80% × 2), it produces warm-up sets rounded to the user's rounding step. Duplicates and anything under the empty bar are dropped. The app inserts them with one tap as `warmup` sets, so they never count toward volume or PRs.

**Shared exercise catalog.** This is reference data, not user data. A global table `fit_catalog` is seeded by a CUSTOM migration from **free-exercise-db** (public domain, about 800 exercises), mapped onto Hevy's enums.

- It isn't synced by rev. Clients fetch `GET /fitness/v1/catalog?version=` and cache it, and the app can bundle it.
- User exercises point to it with `catalog_id`.
- Exercises carry `media` (start/end pictures from free-exercise-db, and the owner's own): see "Exercise media" below.

**IDs are client-generated UUIDs.** Any retried POST is therefore an upsert, never a duplicate.

## Sync

Generalize `services/sync.ts` to a per-domain table registry:

- Each domain (`macro`, `fitness`) has its own table set and its own `SYNC_SCHEMA`.
- Each domain is served at `/{domain}/v1/sync/{status,push,pull,bootstrap}`.

Keep one per-account `rev` counter and lock, so cross-domain server writes stay ordered. Pull filters to the domain's tables. Extend `sync-convergence.test.ts` with fitness tables, with nested parent and child rows edited on three devices.

## API layout under `/fitness`

```
/fitness/v1
  sync/status|push|pull|bootstrap          app
  catalog                                  GET (versioned, cacheable)
  exercises                                GET ?q&muscle&equipment&type (catalog + custom merged) | POST
  exercises/:id                            GET | PATCH | DELETE
  exercises/:id/history                    GET ?from&to: sets per session
  exercises/:id/records                    GET: heaviest, best e1RM (Epley), best set volume, best session volume, most reps, best time; plus set records (best weight for each rep count 1..20); each links to its workout
  exercises/:id/chart                      GET ?metric=heaviest|e1rm|best_set_volume|session_volume|total_reps|best_time&range: one point per session
  exercises/:id/strength-level             GET: beginner…elite for squat, bench and deadlift (see "Statistics")
  routine-folders, routine-folders/:id     CRUD
  routines, routines/:id                   CRUD, nested exercises and sets in and out
  routines/:id/start                       POST: the session plan (exercises, sets, targets with reasons). The app normally builds this offline with the shared engine; this endpoint is the online fallback. Web and MCP don't start live sessions.
  schedule                                 GET | PUT (weekly or rotation)
  schedule/next                            GET ?today: the next session (weekly slot, or next not-done in the rotation), with moves applied
  schedule/moves                           POST {from_date, to_date} | DELETE
  settings                                 GET | PATCH (modules, units, rest default)
  workouts                                 GET ?from&to&cursor: feed cards with title, date, duration, volume, set count and the number of PRs set | POST (nested, idempotent by id; `?preview=true` validates and returns the PRs it would set without saving)
  workouts/:id                             GET | PUT (replace exercises) | PATCH (meta) | DELETE
  workouts/:id/sets                        POST: append sets to an exercise in an existing workout (idempotent by set id)
  records                                  GET: all-time PRs; PRs per workout flagged on workout GET
  summary                                  GET ?weeks=1..52: sessions, volume per muscle, streak, top lifts, plus macros on training vs rest days
  calendar                                 GET ?from&to: training-day heatmap
  stats/overview                           GET ?today: profile header (total workouts, time this week), a 7-day strip (which days were trained, today marked), the muscles trained in those 7 days for the body graph, streak in weeks, lifetime totals (weight lifted, workouts, sets, reps, hours)
  stats/trend                              GET ?metric=workouts|duration|volume|sets|reps&bucket=week|month|year&range: the profile bar chart
  stats/muscles/sets                       GET ?muscles[]&bucket&range: set count per muscle over time
  stats/muscles/distribution               GET ?range&compare=previous: share of sets, volume, workouts and duration per muscle, against the previous period (radar chart)
  stats/main-exercises                     GET ?range: most-logged exercises, with sessions and best e1RM
  stats/muscles/recovery                   GET ?now: per muscle, hours since last trained, weighted recent sets, and a 0–100 recovery score for the body graph
  stats/report                             GET ?period=month|year&date: monthly report or year in review, for any past month or year
  body-measurements, body-measurements/:date   CRUD
  body/chart                               GET ?metric=weight|bf_percent|lean_mass|<circumference>&range: one series; weight comes from the macro weights table
  body/history                             GET ?metric&cursor: newest-first list ("Weight History")
  photos/:sha256                           PUT (raw JPEG/WebP body, metadata already stripped) | GET (F6b; rows go through sync)
  import/hevy                              POST {api_key, timezone?}: 202, reads Hevy in the background (`fetching` → `ready`)
  import/hevy-csv, import/strong, import/fitnotes   POST {csv, timezone?, weight_unit?, distance_unit?}: 201 `ready`
  import/:job                              GET: status, preview (counts, matched and unmatched exercises), progress, result
  import/:job/mappings                     POST {mappings: [{key, exercise_id | null}]}
  import/:job/commit                       POST {mappings?}: 202, writes in the background (`committing` → `committed`)
  export                                   GET ?format=json|csv&dataset=workouts|body: everything (JSON), or workouts or body data (CSV)
/fitness/mcp                               MCP (Streamable HTTP)
/.well-known/oauth-protected-resource/fitness/mcp
```

**REST rules (F2).**

- Nested resources are stored flat and served nested. Positions come from the order of the arrays. `POST` with an existing id replaces that resource, children included (`200` instead of `201`); `PUT` replaces; children it no longer lists are deleted (tombstoned), so retries never duplicate. A nested id that belongs to another parent is refused (`409 id_conflict`); ids belong to the account, so another account's ids are simply theirs. A re-POST of a deleted workout's id replaces any live children left under that id (say, a phone deleted only the parent) rather than adopting them.
- **One transaction per write.** Each write reads what it depends on (existing children, id conflicts, references), works out its changes and applies them in one transaction under the account's sync counter lock (`SyncService.writeWith`), the lock every push and bootstrap takes. Overlapping or retried requests run one after the other, so two POSTs of one workout leave one set of children and two PUTs of a routine leave one list, and a phone push can't re-parent an id between the check and the write. All or nothing: a row the server refuses is `422`, and a write that would be lost as stale is `409 write_conflict`, never a silent `200`.
- **Size:** one request holds at most 30 exercises with 20 sets each (routines and workouts alike), which bounds how long a write holds the lock. Bulk history comes through sync or an import.
- **Exercises:** the library is the catalog plus `fit_exercises`. A row whose `id` is a catalog id is the account's override of that catalog exercise (PATCH on a catalog id saves one); any other row is a custom exercise (POST, with a UUID id). `DELETE` archives, so workouts and history keep the exercise; `PATCH {archived: false}` brings it back. `muscle` filters on the primary muscle. A search whose `q` has no words once punctuation is dropped (`--`) finds nothing.
- **Overrides** hold only the account's own fields: notes, pinned_note, warmup_scheme, its own aliases and archived. Title, type, equipment and muscles are always served from the catalog (the row stores the catalog's values as of the last save, because the synced table needs them, but they are never served); a PATCH giving other values for them is `422 invalid_change`. An override's `aliases` are served as the catalog's followed by the account's own; on PATCH the catalog's are dropped from the list given, so the served list can be sent back as it is, and at most 50 of the account's own are kept (`422 too_many_aliases`).
- **Workouts:** `exercise_title` is snapshotted from the exercise when left out. `exercise_id` and `substituted_for` must be in the account's library. `routine_id` must be one of the account's live routines when REST sets or changes it (`422 routine_not_found`; null is fine); a workout keeps the id of a routine deleted later, and sync never checks it. The feed is newest first by `local_date`, then `started_at` (as an instant), with an opaque cursor (a forged or malformed one is `400 invalid_cursor`). Volume and PR counts on feed cards come with F3.
- **Body measurements:** one per date over REST (`body-measurements/:date`: GET, PUT to set, PATCH to change, DELETE). Sync can't promise that, since two offline phones may each add one for a day, so there's no unique index: readers take a date's most recently changed row, and any REST write to a date tombstones the others. PUT and PATCH must leave at least one value (PUT: `400`; a PATCH clearing them all: `422 no_values`); DELETE removes a measurement.
- **Auth (F5):** fitness data routes take password sessions and tokens (personal access or OAuth) with `fitness:read` for GETs, `fitness:write` for POST, PUT and PATCH, and `fitness:destroy` for DELETE (403 `insufficient_scope` otherwise). The `mcp:*` scopes were granted for the macro diary and don't reach workout data. Sync, export and imports stay session-only. The catalog accepts any token.
- Other accounts' ids are `404`, never `403`.

**Shared identity moves to `/v1`** (phase F-1, before either app ships the new paths): `/v1/auth/*`, `/v1/me`, `/v1/devices`, `/v1/tokens`, `/v1/admin/*`, `/v1/connections`, `/v1/meta`, with the refresh cookie at `/v1/auth`. `/macro/v1` keeps only nutrition data and macro sync; `/fitness/v1` keeps only fitness. OAuth stays shared at `/oauth/*`, serving both MCP servers. Both apps sign in to the same account through `/v1/auth`. Fitness reuses sessions, personal access tokens and OAuth. Add the `fitness:read` and `fitness:write` scopes at the same time as the endpoints that check them.

## Hevy import (one-time migration)

`services/hevy-import.ts` takes the user's key, uses it once and never stores it.

1. Page through `exercise_templates`, `routine_folders`, `routines`, `workouts` and `body_measurements`. Pages hold 10 items, with a jittered backoff between requests.
2. Match exercises to the catalog by title and aliases (case, punctuation and equipment words normalized, so "DB Bench" matches Dumbbell Bench Press).
3. Derive IDs as UUIDv5 from the Hevy IDs, so re-running the import is idempotent.
4. **Review before writing.** An import is staged as a job: `POST import/hevy` returns a preview of counts, matched exercises and **unmatched exercises**. For each unmatched exercise the user maps it to a catalog exercise or keeps it as custom (the default). The chosen mappings are saved as aliases for next time. Only `POST import/:job/commit` writes the data.
5. Write everything through `SyncService.write`.

Hevy body weight goes into the macro `weights` table. A CSV fallback covers non-Pro accounts. The import is audited with `audit()`.

**Cut-over from Hevy.** Because the import is idempotent, it can be re-run as often as needed:

1. Import, then use the new app alongside Hevy while testing. Re-import whenever you like; existing rows update and nothing duplicates.
2. Stop logging in Hevy, run a final import, and confirm the counts against `/v1/workouts/count`.
3. Switch to the new app. Edits made here to imported workouts are overwritten only if you import again, so stop importing after cut-over.

Hevy's API doesn't export progress photos, so those are re-uploaded through a bulk folder upload (F6b).

**Strong and FitNotes** CSV imports use the same pipeline (`services/fitness-import/{hevy,strong,fitnotes}.ts`), each a parser that produces common rows. Exercises are matched to the catalog by name. IDs are UUIDv5 of (source, date, exercise, set index), so re-importing is idempotent.

**As built (F4).**

- **Pipeline.** `services/fitness-import/common.ts` holds the common rows, ids, CSV reading and writing, times, value cleaning and the `Matcher`; `hevy.ts` (API client and CSV), `strong.ts` and `fitnotes.ts` are parsers; `index.ts` is the `ImportService` (jobs); `export.ts` writes the CSVs. Writes go through `FitnessDataService.importBatch` (one `SyncService.writeWith` transaction per batch) and, for body weight, `DataService.importWeights`.
- **Jobs** live in `fit_import_jobs` (not synced; RLS keyed on `currentUserId`; cascades with the account). A job holds the parsed rows, the mappings, a preview (so polling never reads the rows), progress, the result and an error. Jobs expire after 7 days; staging another prunes expired ones and keeps the account's newest 10. A fetch or commit that hasn't moved for 10 minutes, and isn't running in this process, reads as `failed` (`interrupted`) and can be started again.
- **Background work.** Reading Hevy (hundreds of paced requests) and committing (thousands of workouts) run in the API process after the request returns `202`; clients poll `GET import/:job`. When the app closes, running Hevy fetches abort and commits stop after the batch they're writing; both are left `failed` (`interrupted`) and can be started or committed again. One Hevy fetch at a time per account (`409 import_running`), held by a per-account advisory lock while a start checks for a running one, so two at once can't both start.
- **Hevy key.** Lives only in the fetch's closure: never in the job row, an audit row, a log line or an error message (tested). A `401`/`403` from Hevy is `hevy_key_rejected`; `429` and `5xx` back off exponentially with jitter, honoring `Retry-After`, up to 6 tries. Pages of 10 with a 200–400 ms jittered pause. The base URL and fetch are injectable for tests only (`buildApp({hevy})`), not configurable by env.
- **Time zones.** Hevy's API gives UTC instants; local dates come from the request's `timezone` (default `DEFAULT_TIMEZONE`). The CSVs give wall-clock times, read in that zone. Ids are derived from the times as written, so a different zone on re-import can't change them.
- **Matching** (in order): an id the account already has (the custom exercise an earlier import made, or our export's `exercise_id`); the title or an alias, the same after case, punctuation, accents, word order, plurals, "pull up"/"pullups" and abbreviations (`DB`, `BB`, `KB`, `OHP`, `RDL`, …); then the same without filler words (`press`, `grip`, `medium`, `flat`, …). The account's own exercises and aliases win over the catalog's. A match must be unambiguous (the source's equipment can break a tie), else the exercise is unmatched and becomes a custom exercise (`source` `hevy` / `strong` / `fitnotes`; Hevy's type, equipment and muscles, or guessed from the sets and the title) unless mapped. Mappings can also re-map matched ones. On commit a mapping is saved as an alias on the target (a catalog exercise gets the account's override), so the next import matches it as `title`. Archived exercises aren't matched by title or alias (custom ones or catalog ones the account archived), and archived custom exercises aren't matched by id either. When a commit maps an exercise away from the custom exercise an earlier import made for it, that exercise is archived at the end of the commit if no live workout or routine uses it (only import-made ones, `source` other than `custom`; counted as `archived_exercises`), so the next import takes the mapping. Mapping it back to a new custom exercise un-archives it.
- **Commit.** Batches of at most 1,000 rows or 100 parents, each one transaction under the counter lock; progress is saved after each. Every batch is idempotent, so a failed commit is simply committed again. Workouts and routines replace their children (ones the source no longer lists are tombstoned) and come back if deleted here; custom exercises are added only when missing (edits here stay). Body measurements and weigh-ins never replace the account's own on the same date (counted as `kept`); weigh-ins get `source: manual` so the MacroTracker app reads them like any other. Measured on the test stack: 2,000 workouts / 52,000 rows commit in about 40 s.
- **Values** are cleaned before staging: RPE snaps to half steps in 6–10 (else dropped), negatives and junk become null, Strong's and FitNotes' zero-filled columns are dropped, titles are cut to 200 characters. Rows a parser can't read (a bad date) are skipped with a warning in the preview (at most 50). Every row is also checked against its synced table's row schema (weigh-ins against `weight_entries`) when staging, so rows the commit will leave out (a `local_date` of `2024-02-30`, say) are warned about in the preview too; the commit's `result` lists the ones it left out (at most 200, `more_warnings` counts the rest). Numbers take decimal commas (`22,5`) in every column. Distance units: km, mi, m, yd and ft (and their long names); a unit the import doesn't know leaves that distance out with a warning rather than guessing.
- **Hevy CSV vs Hevy API.** Their ids differ (the CSV has no workout ids), so use one route for a history; mixing them duplicates. Our own CSV export carries the ids, so exporting and importing it again (as `hevy-csv`) updates the same rows. The CSV round trip covers its columns; `schedule_slot`, `completed_at` and the targets aren't in it (the JSON export is lossless).
- **CSV formats.** Hevy: `title, start_time, end_time, description, exercise_title, superset_id, exercise_notes, set_index, set_type, weight_kg | weight_lbs, reps, distance_km | distance_miles | distance_meters, duration_seconds, rpe` (times like `5 Jan 2026, 18:00` or ISO). Strong (comma or semicolon): `Date, Workout Name, Duration | Workout Duration, Exercise Name, Set Order (1…, W, D, F; rest timers skipped), Weight, Weight Unit?, Reps, Distance, Distance Unit?, Seconds, Notes, Workout Notes, RPE`. FitNotes: `Date, Exercise, Category, Weight (kgs) | Weight (lbs), Reps, Distance, Distance Unit, Time, Comment`; each date is one workout ("FitNotes", at noon, no end). Uploads are JSON `{csv}` up to `IMPORT_MAX_BYTES` (32 MB).
- **Export CSV.** `dataset=workouts`: one row per set, Hevy's columns above (kg, km, ISO times with offsets) then `rir, custom_metric, local_date, routine_id, workout_id, workout_exercise_id, exercise_id, set_id`; a workout or exercise without sets still gets a row (with the set columns, or the exercise columns too, empty), and importing it back adds no exercise or set for that row. Text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so spreadsheets don't run it as a formula (text already starting with `'`s before one of those gets one more); the `hevy-csv` import takes one such `'` off again, so the round trip is exact. Numbers are never prefixed. (A Hevy export whose text really starts with `'=` would lose that `'`.) `dataset=body`: `date, weight_kg` (the day's last macro weigh-in), `bf_percent, lean_mass_kg` and the 14 circumferences in cm.
- **Audit:** `fitness.import.stage`, `fitness.import.commit` (with counts written and kept, exercises archived and rows left out), `fitness.import.failed`, and `fitness.export` (with the format).

## Ideas adopted from openGym

These are reimplemented from openGym's descriptions; none of its code is used.

1. **Progression engine** (`packages/shared/src/fitness/progression.ts`). It's pure: last performance, the rule and `today` in, targets and a reason out.
   - Rules: `linear` (add weight each success), `greyskull` (linear, with the last set as many reps as possible), `double` (raise reps to the top of the range, then add weight and reset reps), `triple`, and `time` (add seconds).
   - Missed reps never add weight. After N stalls the weight drops by a set percentage (a deload), and the reason says so.
   - Every target carries a reason, for example "+2.5 kg: hit 3×8 last time" or "deload −10%: stalled 3×".
   - As built (F5): a rule is on a routine exercise (`progression`, or none: the routine's values). Working sets line up by position with last time's working sets; warm-ups keep the routine's values. A session hits when every planned working set reached its goal: the target it was planned with (`target_weight_kg` / `target_reps`), else the rule's default (the top of the rep range for `linear` and `greyskull`, the bottom for `double` and `triple`, the routine's duration or last session's for `time`). Stalls are misses in a row at the weight last used, so a deload starts the count again. Increments keep their unit (+5 lb stays +5 lb), results round to the user's step, and a hit always moves at least one step. `greyskull`: twice the goal reps on the last (as many reps as possible) set doubles the jump. `double`: reps climb by one a session until every set reaches the top, then +increment and back to the bottom. `triple`: `double` set by set. `time`: +increment seconds (shown in the reason; there's no duration target column).
   - The mobile app passes `progressionTargets` as its `TargetFn` (`apps/mobile/src/workout/plan.ts`); its input matches. `routines/:id/start` and MCP's `suggest_next_session` use the same function on the server.
   - The web and mobile apps import the same TypeScript module, so there's no port to keep in sync. Golden fixtures still pin its behavior.
2. **Weekly or rotating schedule:** `fit_schedule` and `fit_schedule_moves`. A rotation picks the next routine not yet done. Moving a session changes one date, not the plan.
3. **PRs recalculate on edit:** records are derived, never stored. There's a test for it.
4. **Backup exercises:** `alternates[]` on routine exercises. A swap during a workout keeps the planned sets and reps and records `substituted_for`. History and PRs stay with the exercise actually done.
5. **More set types and effort:** a `rest_pause` set type and a `rir` / `rir_target` effort value alongside RPE.
6. **Export:** everything as JSON or CSV. This also satisfies the "you own the data" goal.
7. **Imports:** Strong and FitNotes alongside Hevy.
8. **Modules on and off:** a `fit_settings.modules` switch read by the web and the app to hide whole areas.

**Deferred:** plate math with gyms (F7) and leaderboards (social, single-owner server). Progress photos moved up to F6b.
**Not taken:** openGym's exercise images, its whole-document sync, its AI coach (MCP covers that), passkeys (they need HTTPS).

## Statistics (Hevy parity, and more)

Everything Hevy shows on its Statistics screen and in its reports, with no Pro gating. Every range is available, including all time.

| Hevy feature                                                                                                   | Ours                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Last 7 days and body map                                                                                       | `stats/overview`: workouts, duration, volume, sets, and the muscles trained (primary counts 1 set, secondary 0.5)                                                                                                                                                                         |
| Profile bar chart (duration, volume, reps per week)                                                            | `stats/trend`, by week, month or year                                                                                                                                                                                                                                                     |
| Set count per muscle group (Pro beyond 3 months)                                                               | `stats/muscles/sets`, any muscles, any range                                                                                                                                                                                                                                              |
| Muscle distribution, chart and body views                                                                      | `stats/muscles/distribution` against the previous period; the body view comes from the same data                                                                                                                                                                                          |
| Main exercises (Pro beyond 3 months)                                                                           | `stats/main-exercises`                                                                                                                                                                                                                                                                    |
| Exercise summary: heaviest, 1RM, best set volume, best session volume, most reps, best time, each with a graph | `exercises/:id/records` and `exercises/:id/chart`                                                                                                                                                                                                                                         |
| Set records (best for each rep count)                                                                          | Part of `exercises/:id/records`                                                                                                                                                                                                                                                           |
| Strength level for squat, bench and deadlift                                                                   | `exercises/:id/strength-level`, from a static table of open strength standards by sex, age and body weight. Body weight comes from the macro `weights` table and sex and age from the profile. Hevy compares against its own users, which we can't, so the label says "standard" instead. |
| Calendar and weekly streak                                                                                     | `calendar`, and the streak in `stats/overview`                                                                                                                                                                                                                                            |
| Monthly report (last month only)                                                                               | `stats/report?period=month` for **any** month: workouts, duration, volume, sets, muscle distribution vs the previous month, sets per muscle, PRs set that month, workout days and top exercises                                                                                           |
| Year in review                                                                                                 | `stats/report?period=year`: the same plus totals, the busiest month, the longest streak and the year's PRs                                                                                                                                                                                |
| Live PR notification                                                                                           | `POST /workouts` and sync push return the PRs the workout set; the app shows them at the moment of logging                                                                                                                                                                                |

**From openGym:**

- **Recovery mode on the body graph.** Each muscle gets a 0–100 score from its recent load and the time since it was last trained.
  - Load is effective sets per muscle: primary 1, secondary 0.5, warm-ups excluded. Each set decays with a 48-hour half-life, scaled up for heavy volume, so 10 sets take longer to clear than 3.
  - The score is 100 minus the decayed load mapped onto a 0–100 scale, clamped.
  - The body graph gets three modes: **Volume** (sets in the period), **Frequency** (days trained), and **Recovery** (the score, from red to green).
  - It's a planning hint, not physiology. The constants live in `stats.ts`, with golden fixtures.
  - `stats/muscles/recovery` takes `now` (a timestamp, not a date) because recovery is hour-sensitive. It stays pure: no clock inside.
- **Lifetime totals:** total weight lifted, workouts, sets, reps and hours, shown in the profile header and the year in review. Bodyweight exercises count the logged body weight, and assisted exercises count body weight minus the assistance.

**Beyond Hevy**, joined with the macro diary:

- Average calories and protein on training vs rest days.
- Body-weight trend against weekly training volume.
- Protein per kg of body weight on training days.

**How it's computed.**

- All of it is derived in `packages/shared/src/fitness/stats.ts`. It's pure, with `today` passed in. The mobile app imports the same module to show stats offline, and golden fixtures pin the results.
- Definitions:
  - **Volume** is weight × reps over normal, failure, dropset and rest-pause sets; warm-ups are excluded. The weight is the total as entered (see "Weights are totals").
  - **Bodyweight volume** uses the logged body weight for that date.
  - **e1RM** uses the Epley formula, for sets of 12 reps or fewer.
  - **Streak** counts consecutive weeks with at least one workout.
  - **Days, weeks, months and years** are bucketed by each workout's `local_date` (the user's local day when it started) and the user's `week_start`, never by UTC, so a late-night workout lands in the right week. `started_at` and `ended_at` stay UTC for duration and recovery.
- On the server, the queries aggregate in SQL over `fit_workout_sets` joined to `fit_workout_exercises` and `fit_workouts`. They use the indexes `(user_id, local_date)` and `(user_id, exercise_id)`, filter tombstones with `live()`, and aren't cached until it's measured to be needed.

## MCP tools (`/fitness/mcp`)

These are thin wrappers over a new `FitnessDataService`. Anything that changes data takes `confirm: true`.

As built (F5): `routes/fitness-mcp.ts`, stateless like `/macro/mcp`, with `fitness:read` / `fitness:write` / `fitness:destroy` and the same `MCP_*_ENABLED` flags. Shipped: `search_exercises`, `get_exercise`, `create_exercise`, `list_workouts`, `get_workout`, `log_workout`, `update_workout`, `delete_workout`, `get_exercise_history`, `get_records`, `get_training_summary`, `get_training_nutrition`, `list_routines`, `get_routine`, `create_routine`, `update_routine`, `log_body_measurement`, `suggest_next_session`, `move_session`. Not yet: `log_sets`, `get_stats`, `get_report`, `export_data`.

They match Hevy MCP's set:

- `search_exercises`, `get_exercise`, `create_exercise`
- `list_workouts`, `get_workout`, `log_workout`, `log_sets`, `update_workout`, `delete_workout`

**Logging through MCP is for after the fact, never live.**

- `log_workout` and `log_sets` work in two steps. The first call returns a preview: exercises matched to the catalog (with any ambiguous names flagged), units converted to kg, and the PRs it would set. Only a second call with `confirm: true` and the same `id` saves it, so retries never duplicate.
- `log_sets` appends to an existing workout, for example "add 2 more sets of curls to today's".
- `get_exercise_history`, `get_records`, `get_training_summary`
- `get_stats` (overview with lifetime totals, trend, muscle sets, distribution and recovery, main exercises) and `get_report` (month or year)
- `list_routines`, `get_routine`, `create_routine`, `update_routine`
- `log_body_measurement`

Additions:

- **`suggest_next_session`:** the scheduled routine with progression targets and their reasons.
- **`move_session`** (`confirm: true`) and **`export_data`**.
- **`get_training_nutrition`:** a cross-domain join with `DataService` (macro).

## Web app: suggested layout

This follows DESIGN.md: glass only on the nav bar and tab bar, solid cards for content. **Live logging happens only in the mobile app** (see [fitness-mobile-plan.md](fitness-mobile-plan.md)). On plain HTTP the browser blocks wake lock and service workers, so the web can't stay awake or work offline. The web is for review, planning, backfilling and corrections.

- **Profile header** (on Fitness home): total workouts, "N hours this week", and the bar chart with Duration / Volume / Reps tabs and a range picker (Hevy's profile screen). Dashboard tiles: Statistics, Exercises, Measures, Calendar.
- **Fitness home** (`/fitness`): today's session or the next session from the schedule, a "Start" button, this week's volume ring per muscle, a streak, and recent PRs.
- **Workouts** (`/fitness/workouts`): a feed of workout cards (title, date, time, volume, records count), grouped by week. The detail view shows exercises, then sets, with PR badges and an edit option.
- **Edit workout** (`/fitness/workouts/:id/edit`, and "Add past workout"): a set grid per exercise (type · weight · reps · RPE/RIR), add exercise or superset, swap exercise, delete with undo, and the PRs it would set, shown before saving. There's no rest timer, no wake lock, and no "start from routine"; those belong to the app.
- **Routines** (`/fitness/routines`): folders containing routines, a routine editor (rep ranges, rest, progression rule, backup exercises), and the weekly or rotation schedule with "move session".
- **Settings** (`/fitness/settings`): modules on or off, units, the default rest time, import (Hevy, Strong, FitNotes) and export.
- **Exercises** (`/fitness/exercises`): catalog and custom exercises with muscle and equipment filters. The detail view has Summary (the six records, each with a chart and a link to its workout), Set records, Strength level for the big three, and History.
- **Progress** (`/fitness/progress`): a last-7-days card with the body map, a trend bar chart (workouts, duration, volume, sets, reps by week, month or year), set count per muscle, a muscle distribution radar against the previous period, main exercises, a year heatmap with the streak, body measurements alongside the macro weight trend, and macros on training vs rest days.
- **Statistics** (`/fitness/stats`): the 7-day strip and front and back body graph with a Volume / Frequency / Recovery toggle, then the advanced list: set count per muscle group, muscle distribution (chart), muscle distribution (body, a weekly heat map), main exercises, and monthly report. The body graph is an MIT-licensed SVG with one path per muscle in our 20-value enum (`react-body-highlighter`, or our own SVG), never Hevy's or openGym's art.
- **Measures** (`/fitness/measures`): the newest progress photos with See All, a chart with the latest value and date, a range picker and Weight / Body Fat / Lean Body Mass / circumference tabs, then the Weight History list. Values show in the chosen unit, for example 172.18 lbs.
- **Reports** (`/fitness/reports/:period/:date`): the monthly report and year in review, for any past month or year.

## Code layout

- `apps/api/src/routes/fitness/{sync,exercises,routines,workouts,stats,body,import}.ts` and `routes/fitness-mcp.ts`
- `apps/api/src/services/fitness-data.ts` and `hevy-import.ts`. Sync is generalized in `services/sync.ts`.
- `apps/api/src/db/schema.ts` gets the `fit_*` tables. Run `make gen-migration NAME=fitness`, plus a `CUSTOM=1` migration for the catalog seed.
- `packages/api-client/` (new): the typed client generated from `openapi.json` (`openapi-typescript` and `openapi-fetch`), moved out of `apps/web/src/api`, plus shared TanStack Query hooks. Used by the web and mobile apps.
- `packages/shared/src/fitness/`:
  - zod request and response schemas
  - row schemas
  - a pure `stats.ts` (e1RM, PRs, volume) and `progression.ts` (targets, reasons, deloads) and `schedule.ts` (next session). No clock, `today` passed in. Imported unchanged by the web and mobile apps; no React, no I/O, so it runs in Node, the browser and React Native.
- Register the routes in `app.ts` with the prefix `/fitness/v1`. Add the web pages under `apps/web/src/pages/fitness/`.

## Phases (each ends with its exit criteria met)

- **F-1:** Move shared identity to `/v1` (see "Shared identity"), regenerate OpenAPI, update the web client, and ship the MacroTracker app on the new auth paths.
- **F0:** Generalize the sync domain registry. The macro tests and convergence test must still pass unchanged.
- **F1:** Schema, catalog seed with aliases, the sync endpoints, RLS isolation tests for every `fit_*` table, convergence with fitness tables, the `FITNESS_ENABLED` flag, account deletion and export covering fitness tables, and the CLAUDE.md fitness invariants.
- **F2:** REST CRUD for exercises, routines, workouts and body measurements, plus `FitnessDataService` and the OpenAPI doc.
- **F3:** Statistics: exercise history, records, set records and charts, the `stats/*` endpoints, reports, muscle recovery, lifetime totals, calendar and streak, strength level, and PRs returned on save. Golden fixtures for `stats.ts`, a recalculate-on-edit test, and a performance check on 5 years of seeded workouts.
- **F4:** Imports (Hevy by API key or CSV, Strong, FitNotes) and export (JSON, CSV). Integration tests against recorded fixtures for each source, and import → export → import round-trips with no duplicates.
- **F5:** Schedule (weekly, rotation, moves), the progression engine with golden fixtures, `routines/:id/start`, settings and modules, MCP tools, and scopes.
- **F6:** Web pages. The mobile app ([fitness-mobile-plan.md](fitness-mobile-plan.md)) can start once F1 and F2 exist; its phases are in that plan.
- **F7:** gyms and plate math: each gym's plates, dumbbells, bars and machine stacks, and target weights rounded to what can be loaded. As built: see "Gyms and plate math (F7)".
- **F8:** signed webhooks (HMAC) for workout finished, PR set, and weigh-in logged. As built: see "Signed webhooks (F8)" below.
- **F6b:** progress photos: local file storage, upload, a gallery and a before/after slider. Added because you use them in Hevy today; the Hevy API doesn't export photos, so they're re-uploaded by hand or from a bulk folder import.

## Operations

- **Flags:** `FITNESS_ENABLED` (off: no `/fitness` routes, MCP server or web pages) and `PHOTOS_ENABLED`, like `MCP_*_ENABLED`. Photo uploads get their own `PHOTO_MAX_BYTES` and rate limit, separate from `BODY_LIMIT_BYTES`.
- **Backups:** the backup job and `make restore-drill` include the photo volume. The drill restores a photo and checks its `sha256`.
- **Account deletion and export:** deleting a user removes all `fit_*` rows and their photo files. Export includes them. The RLS and deletion tests prove nothing is left behind.
- **CLAUDE.md** gets fitness invariants:
  - `fit_*` tables follow the synced-table rules: the mobile app's SQLite tables mirror them, writes go through `services/sync.ts`, and later columns are `.optional()`.
  - `packages/shared/src/fitness` is shared by the server, web and mobile apps. It stays pure (no I/O, no clock, no React or Node APIs) so it runs in all three. A behavior change updates its golden fixtures in the same commit.
  - Weights are totals as entered. Conversions go through `units.ts`. Stats bucket by `local_date`.
  - Photos never reach logs or MCP, and EXIF is always stripped.

## Verification

- `make test`: unit, integration, RLS and convergence tests, with the fitness tables included.
- `make gen-openapi`, which also keeps `make check-openapi` clean.
- An end-to-end run with a real Hevy key on `make up`:
  1. Import, then compare workout and set counts with Hevy's `/v1/workouts/count`.
  2. Spot-check PRs against the Hevy app.
- MCP: `claude mcp add --transport http fitness http://localhost:8080/fitness/mcp`. Then log a workout, retry it with the same id (expect no duplicate), and get the training summary.
- Statistics: compare the stats for imported Hevy history with Hevy's own Statistics screen (sets per muscle, monthly report, exercise records).
- Recovery: golden fixtures show a muscle trained heavily yesterday scores low and recovers over the following days, and that one untrained for a week scores 100. The lifetime total equals the sum of session volumes.
- Units: a lbs user's +5 lb progression and target rounding; 172.18 lbs round-trips exactly.
- Time zones: a workout at 23:30 local on Sunday lands in that week, not the next, for both week starts.
- Warm-ups: golden fixtures for the default scheme in kg and lbs, including a light working weight near the bar.
- Import review: an unmatched exercise mapped to the catalog becomes an alias, and a second import matches it automatically.
- Deletion: deleting a user leaves no `fit_*` rows or photo files.
- Progression: golden fixtures cover success, a miss (no weight added), and a stall that triggers a deload, for every rule.
- Schedule: rotation picks the next not-done routine; a move shifts one date only.
- Playwright: add a past workout, swap an exercise, see the PR preview, save, then see the PR on Fitness home and the workout in the feed.
- MCP: `log_workout` without `confirm` saves nothing; with `confirm` and the same `id` twice it saves once.

## Progress photos (F6b)

- **Storage:** a local Docker volume (`fitness-photos` at `/data/fitness-photos`, `PHOTOS_DIR`), with files named by `sha256` under each user's folder (`<user_id>/<sha256>`). It's free and self-hostable, and backups include the volume (`macrotracker-photos-<stamp>.tar` next to each dump; `scripts/restore.sh` restores both).
- **Endpoints (as built):** `PUT /fitness/v1/photos/{sha256}` takes the raw image (`image/jpeg` or `image/webp`, the row's `content_type` values), checks the body's hash against the path (`422 hash_mismatch`) and the format by magic bytes (`422 invalid_image`), and is idempotent (`201` new, `200` already stored). `GET` on the same path returns the bytes with their content type. Password sessions only, so personal access and OAuth tokens (agents, MCP connectors) never reach photos.
- **Privacy:**
  - Photos are only served through authenticated API routes, with `cache-control: private`; the path is built from the caller's own user id, so there's no way to name another account's file and no public URL.
  - **EXIF:** the stored bytes are what the row's `blob_sha256` names, so the server never changes them. The client strips metadata first (`stripPhotoMetadata` in `packages/shared/src/fitness/photo.ts`, or a re-encode) and hashes the result; the server runs the same function and refuses an image it would change (`422 photo_metadata`, listing what it found). JPEG keeps only JFIF, the ICC profile and Adobe color segments (EXIF/GPS, XMP, MPF, IPTC, comments and trailing data are metadata); WebP keeps only image chunks and ICCP. A small hand-written segment walker rather than a library: the pure-JS EXIF strippers are unmaintained or JPEG-only, and native ones (sharp/libvips) re-encode, which breaks content addressing; the walker also runs unchanged on the phone and the web.
  - No thumbnails or re-encoding on the server: the apps resize before upload.
  - Photos never reach MCP or logs.
  - Deleting a photo removes its file as soon as the tombstone syncs (a sweep of the account after any push or bootstrap with a photo row; the file stays if it was uploaded again since). An hourly sweep of every account removes files no live row names a week (`PHOTO_GC_GRACE_MS`) after their last upload or the last sync of a row naming them, since bytes may arrive before their row. Uploads, downloads and sweeps of one account run one at a time (an in-process lock), so a sweep never removes a file an upload has just reported stored; a sweep that fails for one account is logged (account id and error code only) and the rest go on.
- **Sync:** `fit_progress_photos` rows sync like any other table; a row whose image isn't uploaded yet is fine (`GET` is `404 photo_not_found` until it is). Other devices fetch the image lazily by `blob_sha256`.
- **Client contract:** the device that took a photo pushes its row and uploads the bytes (either order; `PUT` is idempotent). Syncing the row restarts the file's clean-up clock, but bytes uploaded more than a week before their row may be gone: whenever a `GET` for a row it holds the image of is 404, that device uploads it again.
- **Limits:** `PHOTO_MAX_BYTES` (default 15 MiB) and `PHOTO_RATE_LIMIT_MAX` uploads per minute (default 60), separate from the JSON limits.
- **Flag:** `PHOTOS_ENABLED=false` registers no photo routes; rows still sync (rejecting them would fail the phones' pushes), files are still swept and removed with the account, and the export lists no photos.
- **Export:** `GET /fitness/v1/export` (JSON) has the rows as usual plus `photos`: each stored image a live row names, with its size and download URL (same session). Images aren't inlined.

## Gyms and plate math (F7)

- **Data:** one synced row per gym, `fit_gyms` (id, name, unit, and the equipment as JSON columns: `bars`, `plates`, `dumbbells`, `kettlebells`, `machines`, plus `notes`), following every synced-table rule (RLS policy and isolation test, export, deletion, convergence, the phone's SQLite mirror). One row with JSON columns rather than a table per kind of equipment: a gym is edited and synced as a whole, and that's how `fit_schedule.slots` and `progression` already travel. Two optional columns (FITNESS_SYNC_SCHEMA 2, the phone's local schema 2): `fit_settings.active_gym_id` (the gym targets round to; null, or a deleted gym, means the rounding step) and `fit_workouts.gym_id` (where it was done: Start and Quick start record the active gym). The active gym lives in the settings rather than as a flag on gyms, so two offline phones can't leave two gyms active.
- **Units:** equipment is stored in the gym's unit, not converted to kg (an exception to "everything is metric", like a progression increment's unit): plate math works in the gym's unit, and a 45 lb plate must stay exactly 45. Each plate carries its own unit (kg change plates in a lb gym). Only the target and the result cross to kg, through `units.ts`.
- **Plate math** (`packages/shared/src/fitness/plates.ts`, pure, golden cases in `fixtures/fitness/plates`): `gymLoader(gym, {equipment, exercise_id})` works out every weight the gym can load for an exercise once, then `load(kg, policy)` (`down`, `nearest`, `up`; a tie goes up, like the rounding step), `above(kg)` and `below(kg)`. Which equipment: a bar listing the exercise (a trap bar, a leg press sled), else a machine listing it, else by the exercise's equipment (`barbell` → the first bar, `dumbbell` → the dumbbell runs, `kettlebell`, `plate` → one plate). Anything else (bands, body weight, a machine exercise no machine lists) has no plate math, and callers fall back to the rounding step. Barbells load in pairs (`floor(count / 2)` per weight, plates of the same weight pooled); of the ways to load a side, the fewest plates win, then heavier plates first. Machines: every pin (a regular `range` and/or irregular `stack` pins) plus any subset of the add-ons (each used once). `formatLoad` and `plateLine` give "20 + 2×(20, 5) kg", "45 (empty bar)", "stack 42.5 + 2.5 + 1.25", with "≈" when not exact. **Bounded** for any input: sides are a bounded knapsack on a grid at the gym's smallest step (the plates' gcd in hundredths of the unit, at most 32,768 cells), a side holds at most half of 500 kg / 1100 lb, and one weight at most 20 pairs; ranges give at most 1000 weights and machines combine at most 8 add-ons. A hostile gym (30 odd weights × 200) builds in about 60 ms, a lb gym with kg change plates in under 10 ms. Loaders are memoized per gym (by object, then by its equipment as JSON, for the last 16 gyms). The row schema allows 24 plate weights, 100 of each, and 8 add-ons per machine; `fitnessRowRule` refuses repeated machine ids and a machine with neither a stack nor a range.
- **Progression and warm-ups:** with an active gym that has plate math for the exercise, a target that moves (up, or a deload) rounds to the closest loadable weight instead of the step, and a success moves at least to the next loadable weight (none above: it stays, and a `double`/`triple` exercise keeps its top reps instead of dropping back). When that gives another number than the step would, the reason says so: "+10 kg: hit 3×5 last time; rounded to 110 kg (next loadable)". Weights that stay (a miss, the routine's own) aren't touched. A deload at a gym is always lighter: when the closest loadable weight isn't below the stalled one, it's the next lighter loadable weight, and when the gym has nothing lighter the weight stays and the reason says so ("no lighter load at this gym than 16 kg"). The warm-up calculator rounds each step to what the gym loads and starts from the gym's bar. Existing golden cases (no gym) are unchanged; the new ones all set a gym.
- **API:** `GET|POST /fitness/v1/gyms` (POST with an existing id replaces it; `active: true` makes it the active gym), `GET|PUT|DELETE /fitness/v1/gyms/{id}` (deleting the active gym clears `active_gym_id`; workouts keep their `gym_id`), `PATCH settings {active_gym_id}` (422 `gym_not_found` for an unknown gym), and `GET /fitness/v1/plates?weight&unit&gym_id&exercise_id&equipment&policy`: the load, plus the closest lighter and heavier ones (422 `no_active_gym` without a gym). Workouts take an optional `gym_id` (422 `gym_not_found`); left out, a replace keeps the workout's gym, a new live workout (no `ended_at`) is at the active gym, and one logged after the fact (web, MCP `log_workout`) is at none, since where it was done isn't known. Scopes as every data route (`fitness:read` / `write` / `destroy`). `routines/:id/start` and `suggest_next_session` round for the active gym.
- **MCP:** `plate_math` and `list_gyms` (reads).
- **Web:** Fitness › Settings › Gym (the active gym), `/fitness/gyms` and `/fitness/gyms/$id` (bars, plates with counts and units, dumbbell runs, kettlebells, machines with their stacks and add-ons, and the exercises a bar or machine is used for). The workout editor and detail show the plate line under barbell and machine sets: the workout's own gym; only a new workout falls back to the active gym (and records it), as on the phone.
- **Phone:** Settings › Gym (active gym picker, Gyms and plates), a gym editor (`app/gyms`), the plate line on each barbell and machine set row in the live workout and when editing a past one, and Start, Quick start and the warm-up calculator using the active gym. The phone's migration (`0003_fitness_gyms`) resets the pull cursor once, since older builds skipped `fit_gyms` rows on pull.
- **Not done:** plate-loaded machines are modeled as a bar listing the exercise (its sled or carriage as the bar weight); there's no per-hand dumbbell pairing (weights are totals as entered, so a dumbbell is the one weight); no "collars" weight.

## Signed webhooks (F8)

- **Tables (not synced, account-owned, RLS, gone with the account):** `webhooks` (url, events, the encrypted secret, `active`, `disabled_reason`, `consecutive_failures`, the last delivery), `webhook_events` (the outbox: type, the row it's about, the exact body once built) and `webhook_deliveries` (one event to one hook: status, attempts, next attempt, last status code or error). Two security-definer functions are the worker's only view across accounts: `webhook_due_users` (which accounts have work, longest-waiting first) and `webhook_prune` (events older than 14 days, deliveries with them; with webhooks off, also events not yet built).
- **Detection:** at the sync write layer (`services/webhook-events.ts`, called from `SyncService`), so phone pushes, REST, MCP and every other server write are covered once. When the account has an active hook for an event a push's tables can raise, the stored row is read before each applied insert or update: `fit_workouts` going from no `ended_at` (or no row, or a tombstone) to one raises `workout.finished`; `weight_entries` new, or with a changed weight or date, raises `weight.logged`. Events are inserted in the write's own transaction (durable, never for a rolled-back write); a partial unique index keeps a workout to one pending `workout.finished` however many devices report it. It fires once per finish: a workout reopened after its event was built fires again when finished again; reopened and finished again before that, it goes out once. With `WEBHOOKS_ENABLED=false` no events are recorded. Bootstraps, imports (`writeWith(…, { events: false })`) and deletes raise nothing.
- **Building:** the worker (`services/webhooks.ts`, in-process, every 5 s, started by `index.ts`) builds an event 10 s after it was recorded, so the rest of a phone's upload lands first, from the data as it then is (a deleted or reopened workout, or a deleted weigh-in, sends nothing and its event is dropped, so a later finish records a new one). A build that throws is counted on the event (`build_failures`, `build_error`) and retried next run, behind events that haven't failed; after 5 the event is given up on, logged once. `workout.finished` carries the workout as the REST API returns it; when it set records, a `pr.set` event follows with the same `prs` (the shared PR code, against every earlier workout). Each event fans out to the active hooks subscribed to it.
- **Delivery:** Standard Webhooks headers and signature, the body stored once and re-signed per attempt with a fresh timestamp; the event id is the idempotency key. Each attempt leases its delivery just before it is sent, for 2 minutes, well over the longest timeout (`WEBHOOK_TIMEOUT_MS` is capped at 30 s), so two runs never send it together. Each run takes accounts longest-waiting first, four at once, with at most 10 attempts and one timeout's worth of time per account, so a receiver that never answers holds up only its own account. A hook deleted while its request is out is skipped (`/test` answers 404). Retries after 30 s, 2 min, 10 min, 1 h, 3 h, 8 h and 12 h; after 3 deliveries in a row fail for good the hook is turned off (audited `webhook.disabled` after the change commits) and its queued deliveries fail with it.
- **Routes:** `GET`/`POST /v1/webhooks`, `PATCH`/`DELETE /v1/webhooks/{id}`, `POST /v1/webhooks/{id}/rotate-secret`, `POST /v1/webhooks/{id}/test`, `GET /v1/webhooks/{id}/deliveries`; password sessions only, audited. No MCP tools (account management).
- **Flags:** `WEBHOOKS_ENABLED` (default true; off: no routes, no deliveries and no events recorded; events not yet built are dropped), `WEBHOOK_ALLOW_PRIVATE` (default true, for tailnet receivers), `WEBHOOK_SECRET_KEY`, `WEBHOOK_TIMEOUT_MS`.
- **Web:** Settings › Webhooks: add with event checkboxes (the secret shown once), send a test, recent deliveries, a new secret, turn on or off, delete.

## Exercise media

Pictures of catalog exercises (start and end position), with room for GIFs, videos and other sources. Reference data like the catalog: the same for every account, never in git, never in backups.

- **Source:** free-exercise-db's per-exercise JPEG stills at the pinned commit (`exercises/<id>/0.jpg` start, `1.jpg` end; the `images` field of `exercises.json`): 1,746 files for 873 of the 887 exercises, **98.7 MB** in all (about 56 KB each, 15 KB–920 KB, mostly 850×567). Public domain (The Unlicense). openGym's media is licensed for openGym only and is never used.
- **Model:** `media: ExerciseMedia[]` on `CatalogExercise` and `FitExercise` (`packages/shared/src/fitness/media.ts`): `kind` (`image`/`gif`/`video`), `role` (`start`/`end`/`demo`), `sha256`, `content_type`, `width`/`height` (null for video), `bytes`, `source` (`free-exercise-db`/`local`), `license`, `attribution`, `path` (where it is in its source). The free-exercise-db entries live in a jsonb column, `fit_catalog.media`, written by the catalog seed migration (`gen-fit-catalog.ts` maps each exercise's `images` through the committed `fixtures/fitness/free-exercise-db/media-manifest.json`), so they are versioned with the catalog: a jsonb column rather than a `fit_catalog_media` table because the seed already replaces the whole catalog in one generated migration, and media are never queried on their own.
- **What's listed:** the catalog service merges the seeded entries with the owner's local ones (local wins per role) and lists only files the store has. The catalog `version` hashes the merged media, so it changes when pictures arrive. A missing directory, an unreadable `local.json` or a missing file only means fewer pictures; the catalog itself never fails.
- **Storage:** `CATALOG_MEDIA_DIR` (the `fit-catalog-media` volume at `/data/catalog-media`, read-only in the api container): `sha256/<sha256>` for every file, content-addressed, plus `local.json`. The api lists the directory and reads `local.json` again every `CATALOG_MEDIA_RECHECK_MS` (10 s), so new files show without a restart (the catalog's `version` changes only when the listing or `local.json` does). A store it can't read (permissions, a broken mount) keeps the last listing with a warning, and an unreadable file is a 404: media never break the catalog. The backup job doesn't mount the volume: the media are re-downloadable reference data (and the owner's originals stay in their own directory).
- **Fetching:** `make catalog-media` (Docker, the `node` tool container with the volume) checks the store against the manifest and, if anything is missing, downloads the pinned commit's tarball (about 100 MB) from codeload.github.com into memory, takes only the manifest's paths out of it, checks each file's `source_sha256`, strips metadata (`prepareMedia`: the photo stripper for JPEG/WebP; free-exercise-db's files have none, so stored = source), checks the stored `sha256`, and writes `sha256/<hash>` through a temporary name. Nothing in the download chooses a path on disk, and nothing unverified is stored. Idempotent: run again, it says "up to date" without downloading; `VERIFY=1` re-hashes what's there. `make catalog-media-manifest` regenerates the manifest after the pin changes.
- **Originals, no re-encoding:** the stills average 56 KB, so WebP or thumbnail sizes would save little against a new pinned image tool in Docker (sharp/libvips) and a second hash per size. Clients scale them; the phone caches what it shows.
- **Serving:** `GET /fitness/v1/catalog/media/{sha256}`: the bytes with their content type and `cache-control: private, max-age=31536000, immutable` (a hash's bytes never change). Only hashes the catalog lists are served (a stray file in the store isn't), `404 media_not_found` otherwise. Its own rate limit (`CATALOG_MEDIA_RATE_LIMIT_MAX`, 1200 per minute, for picker thumbnails).
- **Auth:** any signed-in caller with any token, like the catalog. Not public: free-exercise-db's pictures could be, but the owner's local media may not be theirs to redistribute, and one rule for the route keeps it simple. The web app fetches with its in-memory token and shows `blob:` URLs (the CSP allows `blob:` for `img-src` and `media-src`); that works over plain HTTP. The phone downloads with its session.
- **Web:** the exercise page shows the start/end frames alternating once a second (Play/Pause, and Start/End to choose a frame by hand); under `prefers-reduced-motion` it starts paused. A `demo` GIF shows after a click under reduced motion; a video (demo, start or end) gets `<video controls>` without autoplay. The exercise list and the picker show a 40 px thumbnail (the first still: never a GIF). The credits line names every listed file's source (a local file's attribution or the owner, with its license), so it doesn't change with the frame on show. Blob URLs are kept per page, at most 200 (least recently used are revoked).
- **Phone:** the same view on the exercise screen, and thumbnails in the library and the exercise picker. Files are downloaded on demand, checked against their hash, and kept under `exercise-media/<sha256>` in the app's documents (not bundled, shown offline once there), up to 100 MB: past it the least recently shown go (`usage.json` remembers when each was shown). A placeholder shows while loading, offline, or when the server doesn't have the file. Reduced motion: no auto-play. A `demo` picture shows below the frames through `<Image>` (Expo's template turns GIF support on for Android); a GIF only after a tap under reduced motion. Videos aren't played on the phone yet (a placeholder says so; expo-video would be the way). The credits are the web's. A catalog cached by an app version before media reads as having none.

### The owner's own media (`source: 'local'`)

The server owner can add pictures, GIFs or videos of their own: they must have the rights to them, and nothing is downloaded for them.

- Put files in `CATALOG_MEDIA_LOCAL_DIR` (default `./catalog-media-local/`, git-ignored) as `<catalog id>/<role>.<ext>`: role `start`, `end` or `demo`; ext `jpg`/`jpeg`, `png`, `webp`, `gif`, `mp4` or `webm`. An optional `manifest.json` names who made them and their license: `{"source": "…", "license": "…", "files": {"<id>/<role>.<ext>": {"source": "…", "license": "…"}}}` (per file wins; the license defaults to "owner-supplied, not redistributed"; `source` becomes the entry's `attribution`).
- `make catalog-media-local` mounts it read-only into the tool container and checks every file: a catalog id, a known role, one file per role, a regular file (no links), the type by magic bytes matching the extension, at most 10 MB (pictures), 20 MB (GIFs) or 50 MB (videos). JPEG and WebP lose their metadata (EXIF/GPS, XMP, …); PNG, GIF and video are stored as they are. Any problem stops it with every problem listed and nothing changed. Otherwise the files go into the store and `local.json` is replaced (so an emptied directory removes them all from the catalog).
- Local entries take each role they give over free-exercise-db's for that exercise, and are served by the same route. They're excluded from git and from backups: keep your originals.

### Adding exercise media from another source

1. Check the license allows redistribution by a self-hosted server (openGym's doesn't). Vendor the source's data under `fixtures/fitness/<source>/` with a README naming the commit and license, as for free-exercise-db.
2. Add the source to `MEDIA_SOURCES` and its license to `MEDIA_SOURCE_LICENSES` (`packages/shared/src/fitness/media.ts`); a new kind (say `video` for a new format) or role goes in `MEDIA_KINDS`/`MEDIA_ROLES` and `MEDIA_CONTENT_TYPES`/`sniffMediaType` if its type is new. The clients render by kind (`image`/`gif` as pictures, `video` as a video), so a kind they already know needs no client change.
3. Give it a manifest (path, source and stored hashes, size, type) generated by a script like `buildManifest`, committed under its fixtures, and a fetch step in `scripts/catalog-media.ts` that downloads the pinned release, verifies it against the manifest and stores by hash.
4. Map its files onto catalog ids in `gen-fit-catalog.ts` (like `catalogMedia`), then write a new catalog seed migration (`make gen-migration NAME=fit_catalog_vN CUSTOM=1`, then `gen-fit-catalog.ts`). It's a data change: no schema change, no client change.

### Custom exercises' media (later, not built)

Custom exercises answer `media: []` today. The intended path reuses the progress-photo store (F6b): an optional `media` jsonb column on the synced `fit_exercises` table (`.optional()` in the row schema so older apps don't wipe it, and a phone migration), entries with `source: 'user'` naming a `sha256`; the bytes go through a per-account route like `PUT/GET /fitness/v1/exercise-media/{sha256}` into `PHOTOS_DIR`-style storage (`<user_id>/<sha256>`, metadata refused, swept when no row names them, in backups since it is user data), and the clients reuse `MediaCache`/`ExerciseMediaView` with that route.
