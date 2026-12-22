# Web part 3: Workout, History, the editors, the schedule and gyms

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fitness's Workout and History places and every editor in the phone's design, able to do everything they do today.

**Architecture:** Pages use `apps/web/src/ui`. An `Editor` page puts Cancel and Save in the shell's top bar and asks before
unsaved changes are lost. Both set editors share one `SetTable`. History and a workout are one route, so the list stays while
the workout beside it changes.

**Tech Stack:** as part 1; no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-22-web-design.md`

## Global Constraints

Those of part 1 (`2026-12-22-web-1-foundation.md`), and:

- Every address keeps working: `/fitness/routines` opens `/fitness`, `/fitness/progress#calendar` opens `/fitness/calendar`.
  New: `/fitness/schedule` and `/fitness/calendar`. All are in `WEB_PAGES`.
- Logging a workout takes no more clicks than before.
- Deleting a workout, routine, folder or gym asks first, with the action named on the button.
- What Home showed and Workout doesn't (training chart, week by muscle, recent records) is on Progress until part 4.
- Blue text is `--tint-text`, or `--tint-on-fill` on gray. One filled button a page (an editor's is Save). Title case for
  buttons, menu items and headers.

## Review Focus

- Leaving with unsaved changes: Cancel, Back, a sidebar link, Sign Out, a reload. After Save, nothing asks.
- Values not touched go back exactly as stored (weights in pounds, seconds, targets, RIR targets).
- A value that can't be read ("8o") is marked and can't be saved, instead of being saved as empty.
- Two quick moves of a routine or folder, and a routine whose folder is gone.
- The workout list with the workout beside it: deleting the open one, Back, and a window made narrower.
- An overdue rotation session, and moving a session twice.

### Task 1: Foundation

**Interfaces, produced:**

- `Editor({title, dirty, canSave?, busy?, onSave, cancelTo, error?, children})`; `useLeave(to)` goes back without asking.
- `Menu` items: `checked`, `disabled`, `section` (a line above a new section). `ListRow` and `ButtonLink`: `search`.
- `SetTable({label, headers, children})`, `CellInput`, `CellSelect`, `SetMenu`, `exerciseItems` in `pages/fitness/SetTable.tsx`;
  `setNames(sets)` in `common.tsx`. Enter moves to the next cell.
- `parseDecimal` reads "1,250" as a thousand.

- [ ] Tests: the redirects, the new addresses, `Menu` states. Then build.

### Task 2: Workout and the schedule

- [ ] Tests: the next session's Start, Move and Put Back; folders open, close and stay so; the routine and folder menus with
      their effect on the server; New Routine in a folder; the schedule's weekly and rotation plans, and moved sessions. Then build.

### Task 3: History, a workout and the calendar

- [ ] Tests: weeks, Older Workouts, list and workout side by side from 1,200 px, Delete from the menu; the month, a day's
      workouts, the year. Then build.

### Task 4: The workout and routine editors

- [ ] Tests: unsaved changes, Enter and Tab, the set and exercise menus, a value that can't be read, a whole workout logged by
      keyboard; those of `fitness.spec.ts` that keep exact values. Then build.

### Task 5: Gyms

- [ ] Tests: add, edit and delete a gym; exercises listed on a bar. Then build.

### Task 6: Checks

- [ ] The pages, menus and sheets in `a11y.spec.ts` (light, dark, 200% text), screenshots at 390, 768, 1,200 and 1,440 px.
      Review, PR.
