# Fitness app: native iOS design (step 1 of 3)

Status: approved by the owner on 2026-12-21. Mockups: "Fitness iOS redesign: before and after" (private canvas, link in chat).

## Why

The iPhone app looks hand-made: a custom font, custom icons, black pill buttons, a hand-drawn tab bar, and web-style
sheets where iOS has menus. The owner wants a standard iOS look and feel, and one published standard behind all the
MacroTracker apps. That standard is Apple's Human Interface Guidelines (HIG).

The whole program, one design and set of PRs per step:

1. **This document:** the shared native kit, and the Fitness app rebuilt on it.
2. The web app moves to the same design.
3. MacroTracker (Flutter) is rewritten in React Native in this repo, as a second app on the same kit.

## Goals

- Every bar, tab, sheet, menu, alert, switch, segmented control and date picker on iOS is the system's own control.
- The system font (San Francisco) with Dynamic Type, SF Symbols, and system colors.
- Fewer dead ends and less clutter: no empty tab, no duplicate settings, a workout you can minimize.
- A kit with no Fitness-specific code, so the MacroTracker app can use it unchanged.

## Not in this step

- New features, except managing custom exercises, folders that open and close, photos side by side, and longer ranges on the body graph (below), or changes to data, sync, the API, or `packages/shared`.
- The web app. It must look exactly as it does now after this step.
- Android polish. Android keeps working and gets the new layout, with plain fallbacks where a control is iOS-only.
- iPad, widgets, Live Activities, Apple Watch.

This fails if it loses a feature, slows down logging a set, or replaces one set of imitation controls with another.

## Constraints

- Free only: no Apple Developer Program, no paid services.
- Offline-first behavior and crash recovery of a live workout stay as they are.
- Every target that can run in Docker does. iOS builds and iOS Maestro run on the Mac.
- iOS 26 and later get Liquid Glass from the system. Older versions get the system's older bars. We draw neither.
- Reduce Transparency, Increase Contrast, Reduce Motion, VoiceOver and Dynamic Type all work.

## Approaches

| Approach                                              | Trade-off                                                                                                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Native controls, React Native content (chosen)** | Bars, tabs, sheets, menus and pickers are the system's. Lists, cards, charts and the set table stay React Native, styled to system metrics. Keeps the tested logic and works on Android. |
| B. Every screen in SwiftUI through `@expo/ui`         | The most native lists, but a rewrite of every screen, separate Android screens, and harder tests.                                                                                        |
| C. Restyle the current components                     | The least work, but still imitations, which is the original complaint.                                                                                                                   |

The owner chose Apple's HIG as the standard, then two apps with one shared kit. A is the way to build that here.

## Visual language

- **Type:** the system font through iOS text styles (Large Title 34 bold, Title 2 22 bold, Headline 17 semibold, Body
  17, Subheadline 15, Footnote 13, Caption 12). Text scales with Dynamic Type. In the set table, scaling stops at the
  largest standard size so its columns still fit. Figtree and its license entry are removed from the mobile app.
- **Icons:** SF Symbols on iOS. Android uses matching Material Symbols. Ionicons is removed.
- **Color:** system colors on iOS, so they adapt to dark mode and Increase Contrast. System blue is the only accent.
  Green means done, red means destructive, yellow marks a record. The black filled button goes away. Macro and chart
  colors stay as data colors. Text and filled buttons in blue use a shade with 4.5:1 contrast.
- **Lists:** inset grouped, corner radius 26, 16-point margins, hairline separators inset to the text. Section headers
  are sentence or title case, not uppercase.
- **Buttons:** one prominent button per screen at most. Other actions are toolbar buttons, menu items or list rows.
- **Labels:** title case for buttons and menu items, as iOS does.
- **Loading:** content comes from the local database, so most screens show it at once. The launch keeps the orb; other
  waits use the system spinner.

## Navigation

Four tabs instead of five:

| Tab       | Holds                                                                   |
| --------- | ----------------------------------------------------------------------- |
| Workout   | Today's session, routines, starting a workout                           |
| History   | Past workouts by week; calendar in the toolbar                          |
| Exercises | The library with search and filters (was Progress › More)               |
| Progress  | Charts, last 7 days, muscles, statistics, measurements, photos, reports |

- Home and Workout merge, because Workout was empty unless a session was running.
- Profile goes away. A person button at the top right of each tab opens **Settings** as a sheet, holding account, sync,
  units, workout defaults, gyms, goal weight, modules, import and export, and About. The duplicated account, sync and
  sign-out blocks are merged.
- Each tab has its own navigation stack with a large title that collapses, so pushed screens keep the tab bar. The
  back button is the system's, with no custom "Back" text.
- Existing deep links keep opening the same content.

### The live workout

- It opens as a full-screen cover over the tabs, with **Minimize**, the workout's name and time, and **Finish**.
  Tapping the name opens a menu: Rename, Add Note, Discard Workout.
- Minimized, it becomes the system's accessory bar above the tab bar, with the name, elapsed time and rest countdown,
  as Music does with the current song. Tapping it reopens the workout. Where that accessory isn't available
  (iOS before 26, Android), the same content sits in a plain bar above the tabs.
- Relaunching with a session in progress reopens the cover, so a killed app returns to where you were.

## Screens

- **Workout:** a card for today's session with Start Workout, and Move in its menu. Then Start Empty Workout, then the
  routines in their folders. While a session runs, starting another is disabled and the card shows Resume.
  - **Folders** replace the Manage Routines screen. Each is a quiet line above its card, in gray 15 regular: an arrow, the name and the number of
    routines. Tapping it opens or closes it in place. Its routines sit in the card below with semibold names and a small
    gray exercise preview, so the routines stand out and the folders don't (the owner's choice). Several can be open. Routines in no folder come last, under Not in a Folder; without any
    folders, the routines are one plain list.
  - The phone remembers which folders are open (on the device only, not synced). The first time, only the folder with the
    routine you did last is open.
  - A routine shows its name, up to two lines of its exercises, and Start. Tapping it opens the routine. Holding it shows
    Edit, Move to Folder, Move Up, Move Down and Delete; the routine's own screen has the same menu.
  - A folder's menu has New Routine, Rename, Move Up, Move Down and Delete Folder. Deleting a folder keeps its routines.
  - Move to Folder is a sheet listing the folders, with the current one checked, No Folder, and New Folder.
  - The + button makes a routine or a folder. Naming a folder is a small dialog with Cancel and Save.
  - The schedule opens from the menu on today's card, or from a row in its place when nothing is planned.
- **Live workout:** one grouped section per exercise.
  - The target shows once under the name when the working sets share it, and under each set when they differ.
  - Values are plain numbers in regular weight in aligned columns, black once the set is done and gray until then. Only
    the exercise name is semibold; its target and the column headings are small and gray. A thin outline marks
    each value still to fill in, and turns blue while you type; it goes away once the set is done. The exercise's rest time
    shows next to its target. The tap areas stay at least 44
    points high. The done button is a thin circle that turns pale green with a green check.
  - Plates, records and the stopwatch stay as they are.
  - Swipe a set left to delete it. Tap its number for type, copy and delete.
  - The exercise's menu holds Add Warm-up Sets, Add Note, Swap, Move Up, Move Down, Superset with Next and Remove. A
    pinned note shows under the name only when there is one.
  - Tapping the RPE heading still switches to RIR.
  - The rest timer is a floating bar with −15, +15 and Skip.
- **Finish:** a sheet with Cancel and Save in its bar, the totals and records, then name and notes.
- **History:** grouped rows by week with name, date, length, volume, exercises and a record count. Swipe to delete,
  with a confirmation.
- **Exercises:** the system search field, with muscle and equipment filters in a toolbar menu. Adding or swapping an
  exercise in a workout or routine opens the same list as a sheet, with suggested swaps first and New Exercise.
  - Your own exercises come first, in their own section. The + button makes one: name, how it's logged, equipment and
    main muscle, as in the picker's form today.
  - A custom exercise's screen gets Edit and Archive. Archiving hides it from the lists and keeps its history. An
    Archived filter lists them, to restore one.
- **Progress:** the weekly chart with its figure, the days trained in the last 7, then rows for the rest. Muscles is the
  first row.
- **Muscles:** its own screen, opened from Progress, so Progress stays short (the owner's choice). It has the Volume,
  Frequency and Recovery switch, the body graph front and back with its current art, and the list of muscles.
  - A menu sets the range for Volume and Frequency: Last 7 Days (the default), Last 30 Days, Last 3 Months, Last Year or
    All Time. The graph and the list both follow it. Past 7 days, Frequency is the average number of days a week, so its
    shades stay comparable. Recovery is about now, so it has no menu.
- **Statistics:** 30 Days, 3 Months, Year or All, then sets per muscle (the top six, with Show All), each muscle's share
  of sets against the period before, and the main exercises. The body graph that's here today is only on Muscles.
- **Measurements:** one card with the chosen measurement (from a menu), its latest value, the range and the line chart.
  Below it, one list with the latest value of every measurement: weight, body fat, lean mass and the 14 sizes the app
  stores, with left and right biceps, forearms, thighs and calves. Tapping one shows its chart and scrolls up to
  it. All Entries opens the history by date, where tapping a day edits it. Body weight keeps its goal band.
  - The + button opens the form: the date, then every measurement, with only the ones you took filled in.
- **Photos:** a grid grouped by day with the pose on each photo, filtered by All, Front, Side or Back (photos with the
  pose Other show under All). The + button offers Take Photo and Choose Photo. Upload problems show above the grid.
  Measurements and Photos are separate rows on Progress instead of one screen with a switch.
  - **Compare** opens from a button next to +, or from a photo. Side by Side (new, and the default) shows two photos with
    their dates and the body fat measured that day, if any (weight too, once MacroTracker's reaches this app). Tap a
    side, then a thumbnail below to change it. Slider is today's before-and-after divider. It starts with the oldest and
    newest photo of the same pose, and a menu picks the pose. With fewer than two photos of any one pose, the button is
    disabled.
- **Reports:** one screen with Month or Year and arrows to step between them: totals against the period before, workout
  days on a calendar (Year shows workouts per month instead), records, muscles and top exercises.
- **Settings:** grouped rows. Choices open system pop-up menus in place, not sheets. Switches save at once, as now.
- **Editors** (routine, past workout, gym, measurement, custom exercise): sheets with Cancel and Save. Closing one with
  unsaved changes asks first.
- **Sign in:** a grouped form with one prominent button, and password autofill as now.
- **Confirmations:** destructive actions use the system confirmation dialog, with the action named on the button.

## The shared kit

A new package, `packages/native-ui`, used by `apps/mobile` and later by the MacroTracker app:

- **Holds:** theme and text styles, icons, list and row parts, buttons, menus, segmented control, sheet and
  confirmation helpers, form fields, loading and empty states, charts, and shared stack and tab settings.
- **Doesn't hold:** routes, data access, workout logic, or anything named after fitness.
- Each part has an iOS version and an Android fallback behind one interface. Screens don't check the platform.
- `packages/design-tokens` gains the new values beside the old ones. The old ones stay for the web until step 2, and
  the generated `tokens.css` doesn't change.

New dependencies, all free and part of the Expo SDK: `expo-symbols` (icons) and `@expo/ui` (menus and pickers).
`expo-router`, already installed, provides native tabs, the accessory bar, toolbars, search and sheets. `expo-blur`
and the Figtree fonts are removed once unused.

## Order of work

Each is a PR to `integration`, and the app works after every one:

1. The kit, native tabs and navigation, Settings. Existing screens move into the four tabs as they are.
2. Workout tab with routine folders, live workout, the accessory bar, Finish.
3. History and its editor, the routine editor and the schedule.
4. Exercises, Progress, statistics, reports, measurements, photos, sign in. Remove the old components, update the docs.

First, a short trial build on the simulator checks the three riskiest parts: the accessory bar updating every second,
numeric entry inside the full-screen cover, and menus from `@expo/ui`. If one fails, its replacement keeps the behavior
described here, using a plain React Native part.

## Done when

- Unit tests pass, with new tests for the kit, and existing behavior tests kept (changed only where a label or place moved).
- All Maestro flows pass on the simulator, updated for the new tabs, plus new ones for minimizing and reopening a
  workout and for killing the app mid-workout.
- Screenshots of every screen are checked in light and dark, at the largest text size, and with Increase Contrast and
  Reduce Transparency.
- Logging a set takes no more taps than today.
- The web app's build and `tokens.css` are unchanged.
- `CLAUDE.md`, `docs/fitness-mobile-plan.md` and the licenses screen describe the new design.

## Left to the builder

Component names and file layout, exact animations, which SF Symbol stands for what, and Android fallback styling.
