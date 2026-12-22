# Web part 2: Dashboard, Diary, Recipes and Weight

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The four `/macro` pages in the phone's design, able to do everything they do today.

**Architecture:** Pages use `apps/web/src/ui`. The food sheets move to `pages/macro/LogFood.tsx`, so the Dashboard can open
them too. One `Sheet` stays open while its content changes, with a Back button in its bar.

**Tech Stack:** as part 1; no new dependency.

**Spec:** `docs/superpowers/specs/2026-12-22-web-design.md`

## Global Constraints

Those of part 1 (`2026-12-22-web-1-foundation.md`). Logging a food takes no more clicks than before. Deleting a diary entry
or a weigh-in stays one click.

## Review Focus

- An emptied amount in Edit: Save is off, and never writes 0. A decimal comma works in every number field.
- A menu in the last row of a list, above the tab bar: it's fully visible.
- The library search filters the library only; which of your recipes are shared stays right.
- A failed refresh keeps what's on screen and shows the error.
- Kilojoules and pounds, including every label a screen reader hears.

### Task 1: Parts

- [x] `Sheet({title, onBack?, onClose, children})`, `Segmented({label, value, options, onChange})`,
      `SearchField({label, value, onChange, autoFocus?})`, `AppButton` kind `delete` (red, no fill), `Page.actions`;
      `Menu` scrolls itself into view and isn't clipped by a list.

### Task 2: Dashboard and Weight

- [x] Tests: Log Food opens from the Dashboard and today's calories follow; a weigh-in with a decimal comma. Then build.

### Task 3: Diary and logging

- [x] Tests: the date field and Today; Back in the sheet keeps the search; Save is off for an empty amount. Then build.

### Task 4: Recipes

- [x] Tests: Share, Update Shared and Remove from Library in the recipe's menu, right while the library is filtered. Then build.

### Task 5: Checks

- [ ] The four pages and their sheets in `a11y.spec.ts`; screenshots at 390, 768 and 1,440 px. Review, PR.
