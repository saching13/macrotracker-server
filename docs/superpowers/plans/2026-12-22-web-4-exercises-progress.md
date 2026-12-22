# Web part 4: Exercises, Progress and the pages under it, import, cleanup

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The rest of the Fitness area in the phone's design, and the old styles gone.

**Architecture:** Pages use `apps/web/src/ui`. The exercise list and an exercise are one route, like History. Progress is a short
page with rows to Muscles, Statistics, Measurements and Reports. The body figures' shapes move to `packages/shared`, so
both apps draw the same art.

**Tech Stack:** as part 1; no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-22-web-design.md`

## Global Constraints

Those of parts 1 and 3 (`2026-12-22-web-1-foundation.md`, `2026-12-22-web-3-fitness-workout.md`), and:

- New addresses: `/fitness/muscles`, `/fitness/statistics`, `/fitness/reports`. All are in `WEB_PAGES`. The old ones stay.
- Nothing the old pages could do or show is lost. Where it goes is in the spec's Pages section.
- Statistics come from the server's endpoints as now; no statistic is computed again in the browser.
- The phone app looks and behaves as before.

## Review Focus

- A new account: every page without a workout, a measurement or a record.
- "All time" ranges, and ranges longer than an endpoint allows.
- Units: pounds, miles and inches, and values not touched go back exactly as stored.
- An archived exercise: opened by its address, restored, and still named in History.
- A measurement on a date that already has one, a future date, and two entries for one date.
- An import of a wrong, empty or very large file, and leaving during an import.

### Task 1: Foundation

**Interfaces, produced:**

- `packages/shared/src/fitness/body.ts`: `BODY_OUTLINE`, `BODY_REGIONS: Record<BodySide, BodyRegion[]>`, `mirrored(shape)`,
  `DRAWN: Record<BodySide, ReadonlySet<MuscleGroup>>`. `apps/mobile/src/stats/ui/body-map.tsx` draws from it.
- The new routes, and the pathless `library` route for `/exercises` and `/exercises/$id`.
- `BarChart` and `LineChart` in `apps/web/src/ui/charts.tsx`, with the last bar in the accent color, and `HBar({label, fraction, previous?, text})`.

- [ ] Tests: the shapes (every muscle drawn or listed as not drawn), the new addresses. Then build.

### Task 2: Exercises

- [ ] Tests: search, filters and Archived; your own first; the exercise beside the list from 1,200 px; New, Edit, Archive and
      Restore; the pinned note; records, charts, strength level and history. Then build.

### Task 3: Progress, Muscles and Statistics

- [ ] Tests: the chart and its measures; the last 7 days; the rows; the figures' values read out, ranges and modes; each part
      of Statistics. Then build.

### Task 4: Measurements and Reports

- [ ] Tests: add, change and delete an entry, in inches; a date that has one; the chart and its ranges; a month's and a year's
      report, and the previous and next one. Then build.

### Task 5: Import, export and cleanup

- [ ] Tests: import with its preview, mapping and result; a file that can't be read. Then build. Remove the old parts and styles
      nothing uses. `CLAUDE.md` and the docs say the web follows the phone's design.

### Task 6: Checks

- [ ] The pages, menus and sheets in `a11y.spec.ts` (light, dark, 200% text), screenshots at 390, 768, 1,200 and 1,440 px.
      Review, PR.
