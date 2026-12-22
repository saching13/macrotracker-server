# Native iOS design 3/4: History, routines and the schedule — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** History, a past workout and its editor, a routine and its editor, the calendar and the schedule use the shared kit and the system's controls.

**Architecture:** Viewing stays in the tabs; editing moves to root modal routes with Cancel and Save, guarded against losing changes. The pure modules (`history/{feed,edit,calendar}`, `routines/{editor,list,planned,schedule-editor}`) don't change; only screens do. Menus shared by two screens have one builder.

**Tech Stack:** as in part 2 (Expo SDK 58, expo-router 58, `@expo/ui`, React Native Testing Library, Maestro).

**Spec:** `docs/superpowers/specs/2026-12-21-ios-native-ui-design.md`

## Global Constraints

- Everything in part 2's plan: Docker only for tools, system blue as the only accent, title case for buttons and menu items, 44-point targets, no platform checks in screens, no em-dash-heavy copy, American English.
- "Editors (routine, past workout, gym, measurement, custom exercise): sheets with Cancel and Save. Closing one with unsaved changes asks first."
- "Destructive actions use the system confirmation dialog, with the action named on the button."
- Old links keep opening the same content: `/history`, `/calendar`, `/workouts/ID`, `/workouts/ID/edit`, `/routines/ID`, `/schedule`.
- No change to data, sync, the API or `packages/shared`.

## Review Focus

1. Typed text not yet committed (keyboard open) when Save is tapped is saved; when Cancel is tapped it counts as an unsaved change.
2. The workout or routine is deleted on another phone while its screen, editor or confirmation is open: a message, not a crash, and Save doesn't bring half of it back.
3. A long history (thousands of workouts) scrolls: rows stay virtualized.
4. Swiping a history row, then scrolling or opening another: no stuck red buttons, and Delete always asks.
5. A routine with no exercises, a superset, a backup and every progression rule all show in the routine's screen and its editor at the largest text size.

---

### Task 1: Kit: a grouped list that virtualizes

**Files:** Create `packages/native-ui/src/grouped-list.tsx`; export it; test `apps/mobile/__tests__/native-ui/grouped-list.test.tsx`.

**Produces:** `GroupedList<T>({ sections: { key: string; title: string; data: readonly T[] }[], keyOf(item: T): string, renderRow(item: T): ReactNode, empty: ReactNode, header?: ReactNode })`: a `SectionList` that looks like `Page` + `Section` (first and last rows rounded at `metrics.listRadius`, separators inset, headers in sentence case, the page's bottom inset).

- [ ] Test: titles and rows show; only the first row of a section has rounded top corners and only the last rounded bottom ones; `empty` shows with no sections. Run, see it fail, implement, pass, commit `feat(native-ui): grouped list for long lists`.

### Task 2: History and the calendar

**Files:** Create `src/history/ui/workout-row.tsx` (replaces `workout-card.tsx`), `src/history/delete.ts` (`useDeleteWorkout(): { remove(id): Promise<void>; error: string | null }`, confirms, then `deleteWrites(sessionOf(...))` from a fresh snapshot); rewrite `history-screen.tsx`, `calendar-screen.tsx`, `month-grid.tsx`; test `__tests__/history/{components,screens}.test.tsx`.

**Row:** name (headline) with a yellow trophy and count at the right when it set records; "Mon, Dec 1 · 48:10 · 3,200 kg" in subheadline gray; exercises, comma separated, up to two lines in footnote gray. Swipe left for Delete. The whole row is one VoiceOver element with a Delete action.

- [ ] Tests: rows by week with every listed fact; tapping opens `/workouts/[id]`; Delete asks "Delete “NAME”?", keeps on Cancel, removes on Delete, shows an error above the list when the write fails; a day in the calendar lists that day's rows; month arrows; an empty history says so.
- [ ] Implement, pass, commit `feat(mobile): history as grouped rows, with swipe to delete`.

### Task 3: A past workout and its editor

**Files:** Rewrite `workout-detail.tsx`, `past-exercise.tsx`, `workout-edit.tsx`; move the editor route to `app/workouts/[id]/edit.tsx` (root modal, `app/_layout.tsx`); tests `__tests__/history/{detail,editors}.test.tsx`, `__tests__/navigation/routes.test.tsx`.

- Detail: large name is the page's first section (day and time range, then Duration, Volume, Sets), records, notes, one section per exercise. Toolbar: Edit, and "…" with Save as Routine and Delete Workout (confirmed).
- Editor: bar with Cancel and Save. Sections: Name, Date, Start, End (`FieldRow`), Notes; totals; the exercise cards from part 2; Add Exercise. Unsaved changes use the guard in `src/navigation/unsaved.ts`, as the gym editor does.

- [ ] Tests: existing behavior kept (typed values saved on Save, invalid time message, limits, `retime`), Cancel with a change asks, Cancel without one doesn't, deleted meanwhile shows the message and Save is off.
- [ ] Implement, pass, commit `feat(mobile): past workout and its editor as a sheet`.

### Task 4: A routine and its editor

**Files:** Create `src/routines/ui/routine-menu.tsx` (`useRoutineMenu({ live, save, onDeleted? }): (routineId: string) => MenuItem[]`, used by the folders and the routine's screen), `src/routines/ui/routine-screen.tsx`, `app/routines/[id]/edit.tsx` (root modal, param `folder`); rewrite `routine-editor.tsx`, `routine-exercise.tsx`; `routines/[id].tsx` in the tabs becomes the screen; tests `__tests__/routines/{folders-ui,routine-screen}.test.tsx`, `__tests__/history/editors.test.tsx`.

- Screen: name, folder, notes; Start Workout (disabled during a workout, says why); one row per exercise with "3 × 5–8 · 60 kg · Rest 2:00", its superset, note, backups and progression. Toolbar: Edit and "…" (the shared menu without Edit).
- Editor: Cancel and Save; Name, Folder (`PickerRow`), Notes; a section per exercise with its set table (same columns module as the live workout), Add Set, Rest, Note, Backups, Progression (`PickerRow`) and its three numbers as rows. The exercise menu: Add Backup Exercise, Replace, Move Up, Move Down, Superset with Next, Remove. Delete is in the routine's menu, not the editor.
- New Routine (from +, a folder's menu, Save as Routine) opens the editor, and a saved new routine lands on its screen only from Save as Routine.

- [ ] Tests: the screen shows each fact; Start works and reports failure; editing, moving and deleting from its menu; after Delete the screen closes; the editor keeps every existing behavior test, reworded; a routine missing on this phone says so.
- [ ] Implement, pass, commit `feat(mobile): a routine's own screen, and its editor as a sheet`.

### Task 5: The schedule

**Files:** Rewrite `schedule-screen.tsx`; move the route to `app/schedule.tsx` (root modal); tests `__tests__/plan/{schedule,screens}.test.tsx`.

- Cancel and Save; Use This Schedule (`SwitchRow`); Type (`Segmented`: Weekly, Rotation) with its explanation as the footer; Week Starts On (`PickerRow`); each day a `PickerRow` of routines and Rest. Rotation days are rows with a menu: Change Routine ▸, Move Up, Move Down, Remove Day; Add Day is a menu of routines and Rest.

- [ ] Tests: weekly and rotation edits save the same writes as before; Cancel with changes asks; a failed save stays open with the error; no routines yet says so.
- [ ] Implement, pass, commit `feat(mobile): the schedule in the system's design`.

### Task 6: Verify, docs, PR

- [ ] Maestro: update `edit-past-workout`; add `routine-edit` (open, change the reps, save, see it on the screen) and `history-delete`.
- [ ] Screenshots of every screen here in light, dark with more contrast, and the largest text; fix what they show.
- [ ] Full unit suite, lint, typecheck, Android bundle, all iOS flows. Remove components nothing uses any more. Update `docs/mobile-install.md`.
- [ ] One Opus review, one fix pass, PR to `integration`, CI, squash merge.
