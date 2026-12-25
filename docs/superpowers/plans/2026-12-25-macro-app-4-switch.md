# MacroTracker App, Part 4: The Switch — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `apps/mobile-macro` has everything left that the old app does: importing history, export and import of a file, reminders, Apple Health and Health Connect, the Android widget, and the last steps of the move.

**Architecture:** Reading other apps' exports and the backup format are pure rules in `packages/shared`, checked against the old app's own answers. Everything they write goes through `data.write`, so it syncs like any edit. Health compares the diary with a phone-only list of what this app wrote there, instead of marking synced rows.

**Tech Stack:** as part 3, plus `expo-notifications` 58.1.11 (as in Fitness), `fflate` 0.8.4 (gzip and zip), `@noble/hashes` and `@noble/ciphers` 2.5.x (the backup's password), all plain JavaScript but the first. Health and the Android widget are small Expo modules in `apps/mobile-macro/modules`, in Swift and Kotlin.

**Spec:** `docs/superpowers/specs/2026-12-22-macrotracker-app-design.md` (What changes, Running both apps, The switch, Order of work 4, Done when). Behavior: the Flutter app at `b0977e5`, read-only in `~/mt-worktrees/flutter-src`: `lib/core/{health,notifications,importers,backup,home_widget}`, `lib/core/db/health_outbox.dart`, `lib/platform`, `lib/features/{import,backup,health,home_widget}`.

## Two updates

1. **Import, files, reminders, the move's last steps** (phases A–C). One PR, then SideStore.
2. **Apple Health, Health Connect, widgets** (phases D–E), last, as the owner asked. SideStore can't give Health access, so until then nothing stops updates through it. Its build must still work from SideStore, with Health shown as unavailable.

## Global Constraints

- Parts 1–3's constraints hold: Docker only for tools, iOS on the Mac; macro's `SYNC_SCHEMA` stays 11 and no column is added; system controls, colors, type and symbols; title case on buttons, menus and headers; 44-point targets; stacked at large text; American English; squash merge to `integration`, never `main`. The live server isn't touched and needs no change.
- **Nothing may lose data.** The old app and its folder are only read. No text suggests deleting the old app.
- **No push.** `expo-notifications` with `enableRemoteNotifications: false`; the built app has no `aps-environment`, or a free account can't sign it.
- Files, their names and their contents never reach logs or error reports. No real exports or backups in tests, fixtures or screenshots.
- Names of other apps appear only where someone chooses what to import.
- A write that can fail says why where the person is looking, and can't run twice from a double tap.

## Review Focus

- Importing a backup while this phone hasn't the whole account, is offline, or an edit arrives meanwhile: nothing replaced by half, and rows made on the web since are neither missed nor silently kept.
- A file that's wrong: cut short, a photo renamed, a 2 GB zip, a wrong password, a backup from schema 10 or 12, another account's backup, rows the server would refuse. Each says what's wrong, and nothing has changed.
- Meals in Health twice, or gone: signing in to another account, Reset, a sync cut short between Health and this app's own list, two edits during a sync, the time zone or clock changing.
- Reminders after signing out, after permission is taken away in iOS Settings, and a tap on one when the app isn't running or is signed out.
- Three years of history: importing it, exporting it, and the first Health sync don't freeze the screen, and stopping halfway leaves a state that finishes by itself later.

## Order

| Phase | Tasks at the same time                                                                | Needs |
| ----- | ------------------------------------------------------------------------------------- | ----- |
| A     | 1 Rules · 2 Groundwork                                                                |       |
| B     | 3 Import history · 4 Export and import a file · 5 Reminders and the move's last steps | A     |
| C     | 6 Verify, PR, SideStore                                                               | B     |
| D     | 7 Health modules and sync · 8 Widgets                                                 | C     |
| E     | 9 Verify, PR, the table of features                                                   | D     |

Each builder has its own worktree, branch and Compose project name (`-p mt-<task>`), and changes only the files it lists. Runs of jest, tsc, eslint or export take turns (`turn.sh`). Before a commit: lint, format, and the touched packages' `typecheck` and `test:unit`.

---

## Phase A

### Task 1: Rules, checked against the old app

**Files:** Create `packages/shared/src/history/{index,csv,xlsx,xml}.ts`, `packages/shared/src/backup/index.ts`, `packages/shared/test/{history,history-golden,backup}.test.ts`, `scripts/{gen-switch-fixtures.sh,switch_fixtures_test.dart}`, `fixtures/switch/**`. Modify `packages/shared/src/index.ts`.

**Produces:**

```ts
// history: pure; the app unzips first
interface HistoryDay {
  date: string;
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
}
interface HistoryWeight {
  date: string;
  value: number;
} // as in the file, averaged per day
interface History {
  source: 'macrofactor' | 'myfitnesspal';
  days: HistoryDay[];
  weights: HistoryWeight[];
  unit: 'kg' | 'lb' | null;
} // null: ask
class HistoryError extends Error {} // its message is for the person
function readSpreadsheet(files: ReadonlyMap<string, string>): History; // an .xlsx's XML parts by path
function readCsvs(files: ReadonlyMap<string, string>): History;
interface HistoryPlan {
  days: HistoryDay[];
  weights: { date: string; kg: number }[];
  skippedDays: number;
  skippedWeights: number;
  partial: string[];
  leftOut: number;
}
function planHistory(
  h: History,
  unit: 'kg' | 'lb',
  have: { intakes: Readonly<Record<string, number>>; weights: Readonly<Record<string, number>> },
  today: string,
): HistoryPlan;

// backup
const BACKUP_SCHEMA = 11;
interface Backup {
  schema_version: number;
  exported_at: string;
  app_version: string | null;
  tables: Record<string, WireRow[]>;
}
class BackupError extends Error {
  readonly code: 'not-a-backup' | 'older' | 'newer' | 'damaged';
}
function readBackup(json: string): Backup;
function backupJson(b: Backup): string;
interface ReplaceInput {
  have: Record<SyncTable, readonly WireRow[]>;
  file: Backup;
}
interface Replacement {
  upserts: { table: SyncTable; row: WireRow }[];
  deletes: { table: SyncTable; id: string }[];
  unreadable: { table: string; count: number }[];
  indb: WireRow[];
  stars: string[];
  counts: Record<SyncTable, number>;
}
function planReplace(a: ReplaceInput): Replacement;
```

- History, as `history_import.dart` and `history_importer.dart`: sheets and columns by name, Excel serial dates, meals summed, days already here skipped, `partial` by `engine.isPartialDay` over the two weeks before. Differences, each named in a test: a date that isn't on the calendar, a day after today, or a number the server would refuse is left out and counted; a CSV may start with a byte order mark; a non-UTF-8 name doesn't stop it.
- The XML reader handles elements, attributes, namespaces, entities, CDATA and comments. It refuses a DOCTYPE, and reads 50,000 cells without a regular expression over the whole text.
- `planReplace`: a synced table's rows not in the file are deleted; the same rows aren't written again; unknown tables are `damaged`, unknown columns dropped, phone-only tables ignored. Only `SYNCED_META_KEYS` are taken from `app_meta`. Foods go by `source`: the person's are synced rows, `indb` and the stars on both kinds of reference foods are the phone's. A column the file doesn't have at all (`archived`, `nutrients`) keeps the account's value. A row the wire schema refuses is `unreadable`, never written, and its stored version isn't deleted.

- [ ] **Fixtures from the old app's own code** (as `gen-body-fixtures.sh`): small generated exports of both kinds and what its parsers and planner answer; a seeded database's backup as gzip, plain and encrypted (test password in the script) with its rows as JSON. The script also takes `fixtures/switch/from-new-app.json.gz` (Task 4 writes it), restores it with the old app's `BackupService`, and checks every row.
- [ ] **Failing tests:** every fixture, then each difference and rule above, one test each.
- [ ] Implement. Commit `feat(shared): reading history exports and backups, checked against the app`.

### Task 2: Groundwork

**Files:** Modify `apps/mobile-macro/{package.json,app.config.ts}`, `pnpm-lock.yaml`, `app/_layout.tsx`, `app/(settings)/_layout.tsx`, `src/settings/{settings-screen,licenses}.tsx`, `src/prefs/prefs.ts`, `src/data/{actions,provider}.ts(x)`. Create route files and stub screens `import-history`, `backups`, `reminders`; `src/files/pick.ts`, `src/data/replace.ts`; tests beside each.

**Produces:**

```ts
interface Prefs { …; reminders: { daily: boolean; time: string; checkIn: boolean } }   // default off, '20:00', off
/** The system's file picker. Null on cancel. Refuses over `maxBytes` before reading. */
pickFile(o: { maxBytes: number }): Promise<{ name: string; bytes: Uint8Array } | null>
/** Text parts of a zip by path; refuses more than `maxBytes` once unpacked, by the sizes in its directory and as it goes. */
unzipText(bytes: Uint8Array, o: { maxBytes: number; only: (path: string) => boolean }): Map<string, string>
importHistory(plan: history.HistoryPlan, source: string, leaveOut: readonly string[]): Promise<void>  // action, one transaction
replaceAll(r: backup.Replacement): Promise<void>                                                      // action, one transaction
```

- `useFinishedSync` moves from `src/move` to `src/sync`, with the words for its problem passed in.
- `importHistory`: one Quick Add at 12:00 per day named "Imported from …", weigh-ins with `source` `import`, `created_at` local noon of the day, and `leaveOut` added to `partial_days`. It checks again which days are free, inside the write.
- `replaceAll`: refuses before the first full sync; the rows, INDB foods and stars change together. A row changed or added since the plan was made stops it with "Your account changed. Try again."
- Settings › Data: Move From the Old App, Import History, Backups, About and Licenses. Tracking gets Reminders.

- [ ] **Failing tests:** each line above; a zip whose directory lies about sizes; the generated iOS project has no `aps-environment`; routes; a three-year import and a 10,000-row replace on sql.js each in one transaction, with the time printed.
- [ ] Implement. `expo-doctor` and both exports pass. Commit `feat(macro): groundwork for importing, files and reminders`.

---

## Phase B

### Task 3: Import History

**Files:** `apps/mobile-macro/src/import/**`; tests in `__tests__/import`.

- Where the file comes from (both apps' menu path, as the old screen says), Choose File, then what would be added: dates, days, weigh-ins, latest weight, how many are skipped and why. Without a unit in the file, a kg/lb choice, first set to the person's.
- Partly logged days are listed with a switch, Leave Out, all off. Import; then what was added and the new expenditure, with Check In when it's due or early is allowed.
- Needs the first full sync. Offline after that works.
- Nothing new: says so, no Import button. The wrong file: which file to export instead.
- [ ] **Failing tests** for each line, importing the same file twice, Choose File canceled, large text. Commit `feat(macro): Import History`.

### Task 4: Backups

**Files:** `apps/mobile-macro/src/backups/**`, `fixtures/switch/from-new-app.json.gz`; tests in `__tests__/backups`.

- The page says first that the server keeps the data and its own backups, that a file is for keeping a copy yourself, and that **progress photos aren't in it**.
- **Export a File:** every table as the old app writes it, all USDA foods without `nutrients`, INDB, stars, `usda_imported`, and `indb_enabled` when INDB is here. Name `macrotracker_backup_yyyyMMdd_HHmmss.json.gz`, `.enc` with a password (typed twice; "It can't be recovered."). The share sheet, then the temporary file goes. It needs the first full sync, and says how many changes haven't synced.
- **Password format** as `backup_encryptor.dart`: `[MACROTRACKER_ENC_V1]`, salt 16, nonce 12, ciphertext, tag 16; AES-256-GCM, PBKDF2-HMAC-SHA256, 100,000 rounds, in steps so the screen stays alive. The password is never kept.
- **Import a File:** pick, password if it needs one (a wrong one asks again), a finished sync, then a page with the file's date and rows beside the account's for each kind, and what's unreadable. "Replace Everything" asks once more: the account's data changes on the web, in the old app and on every phone. Fitness and photos stay.
- **Going back:** just before replacing, the account as it was is saved in this app's own folder (one file, the newest). Undo Last Import imports it the same way, and it goes when the phone's data goes to another account or is reset. If it can't be saved, nothing is replaced.
- Older than 11: "from an older version of the old app. Update it, and export again." Newer: update this app.
- [ ] **Failing tests:** the old app's three files import to exactly its rows; export, then import on an empty account and on a changed one gives the same rows; two phones and an old-app client end up the same after an import (two-app seeds); each Review Focus line on files; the exported file has no unsynced-queue, session or server data.
- [ ] Write `from-new-app.json.gz` from seeded data and run Task 1's script on it. Measure the password on the simulator; above 3 s, use the phone's own PBKDF2 in a small module.
- [ ] Commit `feat(macro): export and import a file`.

### Task 5: Reminders, and the last steps of the move

**Files:** `apps/mobile-macro/src/reminders/**`, `src/move/{move-screen,old-app,words}.ts(x)`, `src/move/last-steps.tsx`; tests in `__tests__/{reminders,move}`.

**Produces:** `plannedReminders(prefs, checkIn: CheckInStatus | null, now: Date): Planned[]` (pure), `RemindersKeeper` (mounted in the root), `ReminderDevice` (the only file that imports `expo-notifications`).

- **Log Your Food:** every day at a chosen time, 8:00 PM at first. **Weekly Check-In:** 9:00 AM on the next check-in day. Unlike the old app's, it comes without opening the app; checking in moves it on a week. While one is overdue, none is planned.
- Texts as the old app's, in this app's words. A tap opens the Diary or the check-in, also from a closed app; signed out, sign-in and nothing more.
- Turning one on asks iOS first. Refused: the switch goes back, with how to allow it and Open Settings. Taken away later: the page says so.
- The keeper plans again at start, on return to the app, and when a setting or the check-in changes; signing out cancels all.
- **Move From the Old App** gets, after the photos: Reminders (what's on there; Use the Same Times turns them on here, then "Turn them off in the old app"), and Apple Health ("Leave it on in the old app for now": the second update replaces this). Read the old `reminder_*`, `health_*` and `health_ignored_imports` from `app_meta`; `health_ignored_imports` is kept for Task 7.
- [ ] **Failing tests** for each line; daylight saving and a new time zone; nothing planned twice after ten starts. Commit `feat(macro): reminders, and the old app's in the move`.

---

## Phase C

### Task 6: Verify the first update

- [ ] Maestro: `import-history`, `backup-file` (export, change something, import, undo), `reminders`; the 16 flows there; Fitness's `log-workout` again.
- [ ] On the simulator with files in Files: both kinds of history, the old app's three backups. A reminder that fires and is tapped with the app closed.
- [ ] Old app client and new app on one account through an import (`two-apps` tests), and against the server that's live now.
- [ ] Screenshots of every new screen in light, dark, largest text and more contrast, each looked at. Installed over build 60 with data kept.
- [ ] Docs, the whole suite, one review against Review Focus on Opus, one fix pass, PR to `integration`, squash merge, SideStore.

---

## Phase D

### Task 7: Apple Health and Health Connect

**Files:** `apps/mobile-macro/modules/health/**`, `src/health/**`, `src/db/schema.ts` with a migration, `app.config.ts`, `Makefile`, `src/move/last-steps.tsx`, the entry editor's note; tests in `__tests__/health`.

```ts
interface HealthDevice {
  state(): Promise<'available' | 'install' | 'none'>;
  ask(p: { readWeight: boolean; writeWeight: boolean; writeMeals: boolean }): Promise<void>;
  weights(from: string, to: string): Promise<{ id: string; at: string; kg: number; source: string }[]>;
  save(r: HealthRecord): Promise<void>;       // rejects when Health refuses
  remove(kind: 'weight' | 'meal', key: string): Promise<void>; // only this app's own; fine when it's gone
}
/** Phone-only. */
health_records { kind: 'weight' | 'meal' | 'imported'; row_id; account_id; fingerprint; at }
```

- **One comparison, no queue:** what should be in Health (from the diary) against `health_records`. Missing: save. Another fingerprint (time, amounts, name): remove, then save. Row gone: remove. The list is written after each record, and every record carries the row's id (`HKMetadataKeySyncIdentifier` with a version, `clientRecordId`), so a sync cut short replaces instead of doubling. A burst of edits waits 3 seconds; one sync at a time.
- **Rows sent:** entries and weigh-ins with `source` `manual`, made after Health was turned on. Imported history never. With **Send Again** (the clean start), also those the old app marked `mt:`.
- **Only the account's own, only when whole:** it runs only when synced and up to date. Another account's records are left alone and never compared; Reset deletes nothing in Health.
- **`health_uuid` is never written by this app for what it sends**: marking would write a whole row and could undo another device's edit. The page says that Health must be off in the old app, and asks before turning on.
- **Weights in:** 90 days the first time, later since the last sync with 2 days over. Skipped: this app's and the old app's (ids starting `com.macrotracker.macro` or `com.sachig2013.macrotracker`, which a sideloading tool may lengthen), one already here by `health_uuid` or by second and weight, one seen before (so deleting it here keeps it away), and `health_ignored_imports`.
- **The page:** Apple Health on or off, the three switches, last sync, Sync Now, what went wrong. iOS never says whether reading was allowed: say so when nothing arrives.
- **Editing an entry the old app sent**, without the clean start: "Apple Health keeps the old numbers. Only the old app can change them."
- **The move's Health step:** turn it off in the old app; then choose: leave its records, or delete them in the Health app (where: profile picture › Apps › MacroTracker) and Send Again.
- **Builds:** `MT_HEALTH=1` adds the HealthKit entitlement and `extra.health`; `make macro-ios` sets it. Without it, as from SideStore, the row says "Needs installing from a Mac" with a link to `docs/mobile-install.md`, and the app never touches HealthKit.
- Android: Health Connect with its permission-reasons activity and a link to install it.
- [ ] **Failing tests** with a fake device that keeps records as Health does: each line, then 200 seeded runs of edits, deletes, account changes and stops at every point, after which Health has each entry once with its current numbers.
- [ ] On the simulator with the Health app: a meal and a weigh-in arrive, change and go; one from Health arrives; a restart in between. Android: compiles, and says untested on a phone.
- [ ] Commit `feat(macro): Apple Health and Health Connect`.

### Task 8: Widgets

**Files:** `apps/mobile-macro/modules/widget/**`, `src/widget/**`; tests in `__tests__/widget`.

- **Android:** the old widget's content (calories left, over or eaten; macros; progress; a fresh day after midnight), in system colors for light and dark; a tap opens the Diary. `widgetFigures(...)` is pure, checked against the old app's `widget_snapshot_test.dart` cases.
- **iPhone, a trial first:** a small widget with an app group, built apart from the app's normal build. It counts only if SideStore installs it on the owner's iPhone, it shows today's numbers, and the app keeps its data. That needs the owner; if it fails or isn't tried, it stays out of the app and the docs say why.
- [ ] Failing tests, implement, commit `feat(macro): the Android widget`.

---

## Phase E

### Task 9: Verify, and finish

- [ ] The flows again plus `health`; screenshots; a build with and one without Health, the second installed over the first update's.
- [ ] `docs/macro-app-features.md`: every feature of the old app and where it is now, or why it went, made by going through its screens and settings one by one.
- [ ] `docs/mobile-install.md`: installing from the Mac for Health; a free account's 7 days and three apps; that it is a second app beside SideStore's, with another id, whose data comes from the server, so photos must have uploaded first.
- [ ] The whole suite, review on Opus, one fix pass, PR to `integration`, squash merge, SideStore.
- [ ] Then the owner uses it for a week beside the old app and compares days, as the spec asks, before switching.

## Decisions

1. **Health compares instead of queueing** what to delete, as the old app does. It also catches edits from the web and other phones, which the old app misses. Cost: a phone-only table, and a comparison over the entries since Health was turned on.
2. **Sent rows aren't marked in the account.** Cost: turning Health on again in the old app sends meals twice; the page says so.
3. **Backups include all USDA foods**, so the old app can read them. Cost: about half a megabyte.
4. **Undo Last Import** isn't in the spec. An import changes every device at once, so one step back is worth a file.
5. **The check-in reminder comes on the day itself**; the old one only appeared when the app was opened.
6. **Own Health module** instead of a library: five calls, against a new native dependency for each platform. Cost: about 300 lines to keep.
