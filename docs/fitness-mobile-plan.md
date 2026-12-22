# Fitness mobile plan: the Expo app

The mobile app is the Hevy replacement in your pocket. It's the **only place where workouts are logged live**. The web app and MCP review, plan, backfill and correct; they never run a session. The server, web and MCP side is in [fitness-server-plan.md](fitness-server-plan.md).

It's built with **React Native and Expo**, in TypeScript, so it shares code and tooling with the web app. MacroTracker's existing Flutter app is unaffected.

## Principles

- **Offline first.** Everything works with no signal: starting a session, logging, rest timers, PRs, next targets and stats. Changes are queued locally and sent with `/fitness/v1/sync/push` when a connection returns. Nothing is lost on a dropped connection or app kill.
- **The phone decides, the server agrees.** The app imports the same pure TypeScript modules the server uses, from `packages/shared/src/fitness`. There's no port to keep in sync:
  - `stats.ts`: PRs, e1RM, volume, recovery
  - `progression.ts`: targets and reasons
  - `schedule.ts`: the next session

  So what the app shows offline matches what the server computes later.

- **Local storage is the source for the UI.** Local SQLite tables mirror the server's `fit_*` tables column for column. The UI reads only the local database, and sync runs in the background.
- **Fast between sets.** Completing a set is one tap with prefilled values. No dialog sits in the way of logging.

## What the app does

### Today

- **Today's session** comes from the schedule: a weekly slot, or the next routine in the rotation, with moved sessions applied. On a rest day it shows when the next session is due.
- **Start** builds the session plan locally: the routine's exercises and sets, each with a target and its reason ("+2.5 kg: hit 3×8 last time", "deload −10%: stalled 3×").
- **Quick start** is an empty workout for days off the plan.
- **Move session** shifts today's workout to another day without changing the plan.

### Live workout

- Each exercise card has set rows (type · weight · reps · RPE/RIR · ✓), with a **Previous** column (the same set from the last time you did the exercise, like "80 kg × 8") and the **target** shown on every row.
- An exercise's **pinned note** ("seat at 4") shows at the top of its card every session and is edited in place.
- **Warm-up calculator:** one tap adds warm-up sets worked out from the first working set (bar × 10, 40% × 5, 60% × 3, 80% × 2 by default, changeable per exercise), rounded to your plates. They're logged as warm-ups and never count toward volume or PRs.
- **Weights are totals, like Hevy:** for dumbbells and one-sided exercises you enter the weight once, and it counts once.
- **Completing a set:**
  - Tapping ✓ fills in the target values if none were entered and stamps `completed_at`.
  - It starts the rest timer, using the exercise's `rest_seconds` or the default.
  - It checks for a PR and shows a badge right away.
- **Rest timer:**
  - It survives a locked screen and a backgrounded app, and buzzes through a local notification and haptics.
  - You can adjust it by ±15 s or skip it.
  - It appears on the lock screen as an ongoing notification on Android. An iOS Live Activity needs a native widget extension, so it comes later (see "Later").
- **Set types:** warm-up, normal, failure, drop set and rest-pause. Supersets are grouped visually, and the rest timer runs after the last exercise in the group.
- **Editing during a session:**
  - Swipe to delete with undo, copy a set, and reorder exercises.
  - Add an exercise from the catalog or your custom ones.
  - Swap to a **backup exercise** when a machine is taken. The planned sets and reps carry over, and `substituted_for` is recorded.
- **Exercise kinds:** timed exercises (planks, hangs, carries) get a built-in stopwatch, and cardio is logged by distance and duration, with `custom_metric` for floors or steps.
- **Live stats:** session duration, volume and set count update as you go.
- **Screen and safety:** the screen stays awake during a session. A session left open over 4 hours prompts you to finish or discard it.
- **Finishing:** a summary shows duration, volume, sets and PRs, plus the next session's targets. You can add a title, notes and a photo.
- **Kept safe:** the in-progress workout is saved locally after every change. Killing the app or rebooting the phone never loses it, and it resumes where you left off.

### History

- **Workout feed:** cards with title, date, duration, volume and records count. Tapping one opens the full session with PR badges.
- **Editing a past workout:** fix values, add or remove sets, or change the date. PRs and stats recalculate, because records are always derived.
- **Calendar:** trained days by month, and a year heatmap with the streak in weeks.

### Routines and schedule

- **Routines:** folders of routines, and a routine editor (exercises, sets, rep ranges, rest, supersets, progression rule, backup exercises). Heavier editing is easier on the web, and both stay in sync.
- **Schedule:** weekly (with a Monday or Sunday week start) or a rotation (A/B/C…).

### Exercises

- **Library:** the catalog (free-exercise-db, bundled with the app so it works offline, updated through `GET /fitness/v1/catalog?version=`) plus custom exercises.
- **Filters:** muscle, equipment, type and archived, in the toolbar's Filter menu.
- **Your own exercises:** listed first; make, edit, archive and restore them. Archiving keeps their history.
- **Picking one** for a workout, a routine or a gym opens the same list as a sheet, suggested swaps first.
- **Exercise detail:**
  - Summary: the six records, each with a chart and a link to its workout.
  - Set records: the best weight for each rep count.
  - Strength level for squat, bench and deadlift.
  - History.

### Statistics

The same set as the web app, computed on the phone so it works offline:

- **Profile header:** total workouts, lifetime weight lifted, "N hours this week", and the bar chart with Duration / Volume / Reps tabs.
- **Last 7 days:** a strip of trained days on Progress.
- **Muscles** (its own screen): the front and back body graph and every muscle, with a **Volume / Frequency / Recovery** toggle, and a range from the last 7 days to all time.
- **Advanced:**
  - Set count per muscle group.
  - Muscle distribution, as a chart against the previous period.
  - Main exercises.
- **Reports:** a month or a year, any past one, in one screen.

### Measurements and photos

- **Body weight** is shared with MacroTracker's `weights` table. Logging it in either app shows in both.
- **Body measurements:** body fat, lean mass and circumferences.
- **Chart:** the latest value and date, a range picker, metric tabs, and the goal range drawn as a band.
- **All Entries:** a newest-first list by date.
- **Progress photos:**
  - Take them with the camera or pick from the gallery, tagged by pose.
  - A grid by day, filtered by pose. Compare shows any two side by side, or with a before/after slider.
  - Uploads happen in the background over sync, with EXIF stripped on the phone before upload.

### Settings

- **Units:** weight in kg or lbs, distance in km or mi, measurements in cm or in. Values are stored in metric and shown in your units, so they round-trip exactly. Progression steps and rounding follow your unit (+5 lb, not +2.5 kg).
- **Gyms and plate math (F7):** Settings › Workouts picks the active gym, and Gyms and Plates edits gyms (bars, plates with counts, dumbbells, kettlebells, machine stacks with add-ons, and which exercises a bar or machine is for). With a gym set, targets and warm-ups round to what it can load (the reason says when that changed the number), each barbell and machine set shows its plates ("20 + 2×(20, 5) kg"), and workouts record the gym. See the server plan's "Gyms and plate math (F7)".
- **Defaults:** rest time, week start, and modules on or off (cardio, body, photos, progression), which hide whole areas.
- **Import:** Hevy (API key or CSV), Strong and FitNotes, run on the server, with the results arriving over sync. **Export:** JSON or CSV.
- **Account:** sign in with the same account as MacroTracker, server URL (tailnet or public), and signed-in devices.

## What the app does not do

- **No social features.** There are no followers, feed sharing or leaderboards.
- **No AI coach inside the app.** Claude through MCP fills that role, with your data staying on your server.
- **No reference foods or nutrition logging.** That stays in MacroTracker. The fitness app only reads body weight, and shows macros on the Progress screen if MacroTracker data exists.

## Tech stack

| Concern              | Choice                                                                                                                                                                                                                                                                                                                                                         | Why                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Framework            | Expo (SDK pinned, managed workflow with config plugins), React Native, TypeScript, React 19                                                                                                                                                                                                                                                                    | Same language and React as the web app                                                          |
| Navigation           | Expo Router (file-based). The system tab bar (`expo-router/native-tabs`) with Workout, History, Exercises and Progress, each with its own stack; Settings is a sheet over them, and the live workout a full-screen modal                                                                                                                                       | Typed routes and deep links, and Apple's navigation without drawing it                          |
| Local database       | `expo-sqlite` with Drizzle ORM and Drizzle migrations                                                                                                                                                                                                                                                                                                          | The same ORM and schema style as the server's `db/schema.ts`                                    |
| Server state         | TanStack Query, with hooks from `packages/api-client`                                                                                                                                                                                                                                                                                                          | The same hooks as the web app                                                                   |
| API client           | `packages/api-client`: generated from `openapi.json` with `openapi-typescript` and `openapi-fetch`                                                                                                                                                                                                                                                             | One typed client for web and mobile. Unlike a Dart app, a TypeScript app gets this for free     |
| Validation and logic | `packages/shared` (zod schemas, row shapes, `stats`, `progression`, `schedule`, `warmup`, `units`)                                                                                                                                                                                                                                                             | Imported directly, not ported                                                                   |
| UI state             | Zustand for the live session, persisted to SQLite after every change                                                                                                                                                                                                                                                                                           | Survives app kill                                                                               |
| Charts               | `react-native-svg` (small hand-written bar, line and horizontal-bar charts in `packages/native-ui/src/charts.tsx`)                                                                                                                                                                                                                                           | `victory-native` 43+ needs a newer Skia than Expo SDK 58 ships; SVG keeps native modules to one |
| Body graph           | `react-native-svg` with an MIT-licensed body SVG, one path per muscle                                                                                                                                                                                                                                                                                          | The same art as the web body graph                                                              |
| Design               | Apple's Human Interface Guidelines on both platforms, through the shared kit `packages/native-ui` (system controls, colors, SF Symbols and text styles; Material Symbols on Android). Values in `packages/design-tokens` (`apple`). See `docs/superpowers/specs/2026-12-21-ios-native-ui-design.md` | One design for the fitness app, the web app and MacroTracker as each moves to it                |
| Device APIs          | `expo-keep-awake`, `expo-haptics`, `expo-notifications` (local, for the rest timer), `expo-image-picker` and `expo-image-manipulator` (re-encoding strips EXIF), `expo-secure-store` (tokens), `expo-task-manager` (best-effort background sync)                                                                                                               | All free, all part of the Expo SDK                                                              |
| Testing              | Jest with `jest-expo` and React Native Testing Library; Maestro for end-to-end flows on a simulator                                                                                                                                                                                                                                                            | Maestro is free and open source                                                                 |

**Sharing with the web app.** React Native doesn't render DOM elements, so screens aren't shared, but everything beneath them is: the zod schemas, the API client and Query hooks, the training logic, units, design tokens, and formatting (`apps/web/src/format.ts` moves to `packages/shared`). The web app stays on Vite. Replacing it with Expo's web target isn't worth it: the web is for planning and review, not live logging.

## How the app is built

The app is written in TypeScript, but TypeScript doesn't run on the phone. It's compiled to JavaScript and packaged inside a real native app:

```
┌──────────── installed app (.apk / .ipa) ────────────┐
│ Native shell (Kotlin on Android, Swift on iOS)       │
│  - generated by Expo from app.config.ts              │
│  - real native views, SQLite, camera, notifications  │
│            ▲ JSI (a C++ bridge)                       │
│ Hermes JavaScript engine, embedded in the app        │
│  - runs our code: screens, sync, stats, API client   │
│  - code ships as precompiled Hermes bytecode         │
└──────────────────────────────────────────────────────┘
```

`<View>` and `<Text>` become native views, not a web page. Because the logic layer is plain JavaScript, `packages/shared` and `packages/api-client` run on the phone unchanged.

**Build pipeline**

1. **TypeScript → JavaScript:** Metro bundles `apps/mobile` and `packages/*`, with Babel stripping the types. `tsc` checks the types separately, as the web app does.
2. **JavaScript → bytecode:** release builds precompile the bundle with Hermes.
3. **Native projects:** `npx expo prebuild` generates `android/` and `ios/` from `app.config.ts`, covering permissions, icons and the plain-HTTP exceptions. The generated folders aren't committed; `app.config.ts` and config plugins are the source of truth.
4. **Native build:**
   - **Android:** Gradle produces a signed `.apk`. This runs **in Docker** on Linux, in a `mobile-android` image with the JDK and Android SDK (`make mobile-apk`).
   - **iOS:** Xcode produces the app. This runs **on the Mac** (`make mobile-ios` there, which runs `npx expo run:ios --configuration Release --device`). It's the one exception to "Docker only", and CLAUDE.md should say so.

## Repository, development and install

- **Where it lives:** `apps/mobile` in this monorepo, so it uses `packages/*` through pnpm workspaces without publishing anything. Metro needs `watchFolders` for the workspace root and `node-linker=hoisted` (or Expo's monorepo settings) to resolve pnpm's symlinks.
- **Docker:**
  - Type-checking, linting, unit tests and `openapi` generation run in the `node` service like the rest of the repo.
  - The Metro dev server runs in Docker too (`make mobile-dev`), and phones connect over the LAN or tailnet.
- **Development loop:**
  - Install a **development build** on each phone once: Android with `make mobile-apk-dev`, iOS from the Mac.
  - Rebuild it only when native dependencies or `app.config.ts` change.
  - Otherwise saving a file refreshes the phone in about a second through Metro, with no native recompilation.
- **Installing release builds:**
  - **Android:** a signed `.apk` installed with `adb install` (USB or Wi-Fi) or downloaded from GitHub releases or this server. The signing keystore stays outside the repo, mounted into the build container.
  - **iOS:** from the Mac with Xcode. With a free Apple ID the app expires after 7 days and is reinstalled from the Mac. With a paid developer account ($99/yr), TestFlight or ad-hoc installs last up to a year. Nothing in the plan needs the paid account.
- **Updates without reinstalling:** JavaScript-only changes can ship through `expo-updates` from a self-hosted update endpoint on this server, as long as the native layer hasn't changed. This comes later; until then every update is a rebuild and reinstall.
- **No paid services:** no EAS cloud builds or EAS Update. Everything builds locally in Docker (Android) or on the Mac (iOS).
- **Plain HTTP must keep working** (tailnet):
  - iOS App Transport Security blocks plain HTTP by default, and `NSAllowsLocalNetworking` doesn't cover tailnet `100.x` addresses. Like Android, the app allows cleartext to any server (`NSAllowsArbitraryLoads` in `app.config.ts`), since the URL is only known at sign-in.
  - Android needs `usesCleartextTraffic`, or a network security config scoped to the tailnet.
  - The server URL is entered on the sign-in screen and stored locally.

## Phases (each ends with its exit criteria met)

These start once server phases F-1, F1 and F2 exist.

- **M0, foundation:**
  - Create `apps/mobile` (Expo and Expo Router) and move the API client into `packages/api-client` and the tokens into `packages/design-tokens`; the web app switches to both.
  - Add `make mobile-dev`, the `mobile-android` Docker image with `make mobile-apk-dev`, and lint and typecheck for the app in CI.
  - Install development builds on an Android phone (from Docker) and an iPhone (from the Mac).
  - Exit criteria: the app signs in over plain HTTP on the tailnet on both platforms.
- **M1, local database and sync:**
  - Drizzle schema for the `fit_*` tables, and a sync engine (bootstrap, pull, push, retry with backoff) over the shared row schemas.
  - Exit criteria: offline edits on two phones converge through the server.
- **M2, live workout:**
  - Today, Start and Quick start, set rows with Previous and target, rest timer with notifications, keep-awake and haptics, warm-up calculator, backup exercises, PR badges, and finishing a workout.
  - Exit criteria: a full session survives airplane mode and an app kill.
- **M3:** history, editing past workouts, the calendar, routines and the schedule.
- **M4:** exercises and statistics (charts, the body graph with Volume / Frequency / Recovery, reports), all computed locally.
- **M5:** measures and progress photos (camera, EXIF stripped, background upload, before/after slider).
- **M6:** settings, units, modules, import status and export; release builds (`make mobile-apk` in Docker, `make mobile-ios` on the Mac) and install docs; the Maestro end-to-end suite.
  - Settings (the person button on every tab) is one sheet. Its first row opens Account: server, email, sync status, Sync Now, the reset for another account's data, and Sign Out, which asks first when changes haven't synced. It ends with import and export, and About (version, build number, commit, Licenses: the app, Figtree's OFL with its text, free-exercise-db, and the libraries, with a test that every dependency is listed). There's no list of import jobs on the server (`GET import/{job}` reads one), so Import and Export open the web app's `/fitness/import` page on the signed-in server instead of running on the phone.
  - Release builds: the build number (`versionCode` / `buildNumber`) is `HEAD`'s commit count, passed by the Makefile as `MT_BUILD_NUMBER` with the commit as `MT_GIT_COMMIT`; Expo's template defaults (Hermes, R8 with its keep rules); plain HTTP still allowed; `prebuild --clean` for releases. `make mobile-apk-preview` is the same release build signed with the public debug key, for testing and Maestro. Original placeholder icon and adaptive icon (`scripts/gen-icons.py`); no splash image, so no `expo-splash-screen`.
  - Install, update and troubleshooting: `docs/mobile-install.md`.
  - Maestro: `apps/mobile/.maestro/` (sign-in with an API seed, schedule move, start a routine → log sets → finish, airplane mode with a kill and relaunch, editing a past workout, a measurement, units in Settings; photo add is tagged `pending` until checked on a device). `make mobile-e2e` runs them with Maestro and adb in Docker (`docker/maestro`) against a USB phone, a network device (`ADB_CONNECT`) or the headless emulator from `make mobile-emulator` (`docker/mobile-emulator`, KVM); `make mobile-e2e-ios` runs them on the iOS simulator on a Mac host, the one exception. They can't run in CI.
  - Exit criteria: the checks pass in Docker (lint, typecheck, unit tests, `mobile-export`), a release APK builds in Docker, and the Maestro flows pass on an Android emulator or phone and, without the airplane-mode flow, on an iOS simulator.

## Verification

- Unit tests (Jest) for the sync engine, the session store and unit display, plus the shared logic's golden fixtures, which already run on the server.
- Maestro flows (`apps/mobile/.maestro`; see `docs/mobile-install.md`): `make mobile-e2e` in Docker on an Android phone (USB or `ADB_CONNECT`) or the Docker emulator (`make mobile-emulator`), and `make mobile-e2e-ios` on a Mac's iOS simulator:
  - Start a routine, log sets offline, kill the app, reopen it, finish, then go online and sync (`offline-kill-relaunch`; seeing the workout on the web is by hand).
  - Switching to lb switches the rounding step to lb (`settings-units`); the +5 lb targets themselves are unit-tested (`__tests__/plan`).
  - A photo uploads (`photo-add`, `pending` until checked on a device); that it carries no GPS data is unit-tested with the photo pipeline.
  - Also: sign-in from a clean install, moving a scheduled session, editing a past workout, and a measurement.
- By hand on a real phone over the tailnet: plain HTTP sign-in, a rest-timer notification with the screen locked, and keep-awake.

## Sync contract

- **Scope:** `/fitness/v1/sync/{status,push,pull,bootstrap}`, with its own `SYNC_SCHEMA`.
- **IDs:** client-generated UUIDs, so retries are idempotent.
- **Conflicts:** last writer wins per row, resolved by the server's `rev`, the same as MacroTracker. The 3-device convergence test covers fitness tables.
- **Photos:** the row syncs like any other; the bytes go separately to `PUT /fitness/v1/photos/{sha256}` (metadata stripped on the phone first, idempotent), in either order. A device that gets a 404 for a photo it holds uploads it again. Other devices download full images by hash and cache them; there are no server thumbnails.
- **Changing the schema:** a column added later must be `.optional()` in the server's row schemas, so older apps don't wipe it. A local Drizzle migration adds it on the phone.
- **Contract test:** the app's sync tests push and pull rows validated by the same zod row schemas the server uses (`packages/shared/src/sync/fitness-rows.ts`), so a mismatch fails at type-check or in tests, not in the field.

## Later

- **Watch apps** (Apple Watch, Wear OS): complete a set and run the rest timer from the wrist. These need native code (SwiftUI and Kotlin) through Expo config plugins.
- **iOS Live Activity** for the rest timer, through a config plugin and a small SwiftUI widget extension.
- **Health integrations:** Apple Health or Health Connect for body weight and workouts.
