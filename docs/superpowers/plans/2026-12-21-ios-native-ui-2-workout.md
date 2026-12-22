# Native iOS design 2/4: Workout tab, live workout, accessory bar, Finish

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Workout tab holds the routines in folders, the live workout is calm and native, and a minimized workout stays in reach above the tabs.

**Architecture:** The kit gains the missing native parts (toolbar menu, context menu, name dialog, swipe row, plain accessory). Folder logic stays in `src/routines/list.ts`; the live session logic in `src/workout/live.ts` doesn't change. Finish and Move to Folder become system sheets, as routes.

**Tech Stack:** Expo SDK 58, expo-router 58 (`Stack.Toolbar`, native tabs), `@expo/ui` menus, React Native 0.88, Jest, Maestro.

**Spec:** `docs/superpowers/specs/2026-12-21-ios-native-ui-design.md` (The live workout; Screens: Workout, Live workout, Finish)

## Global Constraints

- No change to `apps/web`, `apps/api`, `packages/shared`, or synced data.
- Screens never check `Platform.OS`; the kit does. The kit holds nothing named after fitness.
- System blue is the only accent; green is done, red destructive, yellow a record. At most one prominent button a screen.
- Title case for buttons and menu items; section headers in sentence or title case. Tap areas at least 44 points high.
- Logging a set takes no more taps than today: type or accept the target, tap the check.
- Nothing typed is lost when a screen closes (`ScreenEdits`).
- `ExerciseCard` and `SetRow` are also used by the past-workout editor: its behavior and tests stay.
- No new dependencies.

## Review Focus

1. A folder deleted, or a routine moved, on another device while the tab is open: routines still show, under Not in a Folder.
2. The first launch with folders but no history: at least one folder is open, never a wall of closed lines.
3. The app killed mid-workout reopens the cover once; minimizing it afterwards must not bring it back.
4. A write that fails on Start, Finish or Delete says so where the person is looking.
5. Largest text size: the set table's columns fit, and the accessory bar isn't cut off.

---

### Task 1: Kit parts

**Files:** Modify `packages/native-ui/src/{controls,navigation,list,icon,index}.tsx?`; create `packages/native-ui/src/{prompt,swipe}.tsx`; extend `apps/mobile/jest/{expo-ui-menu,expo-router-screens}.tsx`; test `apps/mobile/__tests__/native-ui/{controls,prompt,swipe,navigation}.test.tsx`.

**Interfaces produced:**

- `ContextMenu({ items, onPress, accessibilityLabel, testID, children })`: tap runs `onPress`, holding opens the menu; the same items are accessibility actions.
- `HeaderAction` gains `menu?: readonly MenuItem[]`: the toolbar button opens a system menu.
- `useTextPrompt(): { prompt(o: { title; message?; placeholder?; initial?; action }): Promise<string | null>; element: ReactNode }`: the system's dialog on iOS, a small dialog on Android; trimmed, null for cancel or blank.
- `SwipeRow({ action, onAction, children })`: swiping left uncovers a red button; also an accessibility action.
- `AppTabs` `accessory` shows on every platform; `usePageBottomInset()` leaves room for the plain one.

- [ ] Tests first: a menu action's items reach the toolbar; ContextMenu tap and item; prompt resolves the trimmed text, null on Cancel and blank; SwipeRow runs its action by button and by accessibility action; the plain accessory shows on Android and iOS 18, the system's on iOS 26.
- [ ] Implement, run `jest native-ui`, typecheck. Commit `feat(native-ui): toolbar menus, context menus, prompts and swipe rows`.

### Task 2: Which folders are open

**Files:** Create `apps/mobile/src/routines/open-folders.ts`; add `KV.openFolders = 'routines.openFolders'`; expose `kv` reads through `LiveWorkout.kv`; test `apps/mobile/__tests__/routines/open-folders.test.ts`.

**Interfaces produced:** `NO_FOLDER = 'none'`; `firstOpen(groups, workouts): string[]` (the folder of the routine done last; else the first group); `toggleOpen(open, id): string[]`; `useOpenFolders(live, groups, workouts): { isOpen(id): boolean; toggle(id): void }` (stored on the device only).

- [ ] Tests: last-done routine's folder; no history gives the first folder; a stored list wins, an empty one included; toggling twice returns the same list; survives `kill()`.
- [ ] Implement. Commit `feat(mobile): remember which routine folders are open`.

### Task 3: The Workout tab

**Files:** Rewrite `src/workout/ui/today-screen.tsx`, `src/routines/ui/today-plan.tsx`; create `src/routines/ui/routine-folders.tsx`, `src/routines/ui/move-routine.tsx`, `app/move-routine.tsx`; delete `src/routines/ui/routines-screen.tsx`; `app/…/routines/index.tsx` redirects to `/`; tests `__tests__/routines/folders-ui.test.tsx`, `__tests__/plan/screens.test.tsx`, `__tests__/navigation/routes.test.tsx`.

- [ ] Tests: a folder's line opens and closes its routines; folder and routine menus write what `list.ts` returns; deleting a folder keeps its routines; Move to Folder checks the current one; Start failing shows why; starting is disabled during a session and the card shows Resume; + makes a routine and a folder; with no folders the routines are one plain list; a routine in a vanished folder shows under Not in a Folder.
- [ ] Implement. Commit `feat(mobile): routines in folders on the Workout tab`.

### Task 4: The live workout

**Files:** Rewrite the view parts of `src/workout/ui/{live-screen,exercise-card,set-row,number-cell,rest-bar,summary}.tsx`; `app/workout.tsx`; tests `__tests__/workout/{components,live-screen}.test.tsx`.

- [ ] Tests: a shared target shows once in the header and not under the sets; different targets show under each; the rest time shows beside it; the note shows only when there is one and Add Note opens it; swipe deletes a set; the exercise menu's items and their disabled states; the title menu renames, edits the note and discards after `confirm`; the RPE heading still switches and the choice survives minimizing (deferred minor from PR 1).
- [ ] Implement. Commit `feat(mobile): calmer live workout`.

### Task 5: Minimize, accessory bar, relaunch, Finish

**Files:** Create `src/workout/ui/{workout-accessory,finish-screen}.tsx`, `src/navigation/reopen-workout.tsx`, `app/finish.tsx`; modify `app/_layout.tsx`, `app/(tabs)/_layout.tsx`; tests `__tests__/workout/{accessory,finish}.test.tsx`, `__tests__/navigation/reopen.test.tsx`.

- [ ] Tests: the bar shows name, time and rest only during a session and opens the workout; a session found at launch opens the cover once, and not after minimizing or for one started later; Finish saves name and notes and returns to the summary; a failed save stays on the sheet and says why; Cancel changes nothing.
- [ ] Implement. Commit `feat(mobile): minimized workout bar, Finish sheet, reopen after a kill`.

### Task 6: Verify, document, PR

- [ ] Update the Maestro flows; add folders, minimize-and-reopen by the bar, and kill mid-workout. All pass on the simulator.
- [ ] Look at every changed screen in light, dark with Increase Contrast, and the largest text size.
- [ ] Update `docs/fitness-mobile-plan.md` and `CLAUDE.md` where they describe the old screens.
- [ ] All checks, one independent review on Opus, one fix pass, PR to `integration`, CI, squash merge.
