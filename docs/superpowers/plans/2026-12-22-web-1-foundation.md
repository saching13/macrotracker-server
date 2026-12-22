# Web part 1: parts, areas, Settings and sign in

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The web app gets the phone's look, two areas (`/macro`, `/fitness`), and new Settings and sign-in pages.

**Architecture:** `packages/design-tokens` writes Apple's values into `tokens.css`. New parts live in `apps/web/src/ui/`. One
`Shell` draws an area's navigation, a tab bar under 900 px and a sidebar from there. Old addresses redirect in the router.

**Tech Stack:** React 19, TanStack Router and Query, plain CSS, Playwright, `@axe-core/playwright` (tests only).

**Spec:** `docs/superpowers/specs/2026-12-22-web-design.md`

## Global Constraints

- Docker only: no `node` or `pnpm` on the host. No new runtime dependency. CSP stays `'self'`; plain HTTP must work.
- System font; `rem` sizes; body 17 px under 900 px and 15 px from 900 px. Card radius 26 px / 16 px. Targets at least 44 px.
- Blue is the only accent: `--tint-text` for text, `--tint-fill` for filled buttons. Text contrast is at least 4.5:1.
- Title case for buttons, menu items and section headers.
- Every address that works today keeps working, with its query and `#` part.

## Review Focus

- `/diary?date=2026-12-01` opened signed out: after signing in, the diary shows that date at `/macro/diary`.
- Fitness switched off: `/macro/settings` has no Open Fitness row, and `/fitness` still offers a way back.
- 200% text and 320 px width: no sideways scrolling, and no label cut off in the tab bar.
- A failed Revoke or Sign Out of a device: the dialog closes and the error shows.
- An unknown settings page (`/macro/settings/nope`): a message and a way back, not a blank page.

---

### Task 1: Apple's values in tokens.css

**Files:** `packages/design-tokens/src/{tokens,apple}.ts`, a new `src/css.ts`, `test/tokens.test.ts`; `apps/web/src/tokens.css`

**Interfaces:** Produces `--tint`, `--tint-text`, `--tint-fill`, `--on-tint`, `--green`, `--red`, `--yellow`,
`--switch-on`, `--sidebar`, and a `--secondary-label` that is `#5f5f66` in light.

- [ ] Test: `toCss()` contains `--tint-text: #0064c8;` and `--tint-fill: #0071e3;`; and `contrast(fg, bg) >= 4.5` for
      secondary label, tint text and red text on both backgrounds in both schemes, and for `onTint` on tint fill.
- [ ] Run `vitest run packages/design-tokens`; expect FAIL. Move `toCss` to `css.ts`, add the values, run `make gen-tokens`; expect PASS. Commit.

### Task 2: Two areas

**Files:** new `apps/web/src/shell.tsx`; `main.tsx`; `apps/api/src/routes/web.ts`; `apps/api/test/unit/web-pages.test.ts`;
`apps/web/vite.config.ts` (proxy only `/macro/v1` and `/macro/mcp`); links in Dashboard, Diary and FitnessSettings; new `e2e/areas.spec.ts`

**Interfaces:** Produces `AREAS: Record<'macro' | 'fitness', { name: string; home: string; places: { to; label; icon }[] }>`,
`useArea(): 'macro' | 'fitness'`, `<Shell>`. The `nav` keeps the name "Sections".

- [ ] Tests (e2e): `/` opens `/macro`; `/diary?date=2026-12-01`, `/recipes`, `/weight` and `/settings` land under `/macro`
      with their query; each area's nav lists exactly its four places; no nav link leads to the other area; the
      `/macro` settings row "Open Fitness" opens `/fitness`, and "Open MacroTracker" goes back.
- [ ] Tests (e2e): the profile button (named "Account") is on every page at both sizes; its menu shows the email, Settings
      opens the area's settings, Sign Out ends the session; arrow keys, Escape and focus return work. `Menu` moves here
      from Task 3 for it.
- [ ] Unit: `web-pages.test.ts` knows the `macro` parent. Expect FAIL, then implement. Redirects are routes with
      `beforeLoad: ({ location }) => { throw redirect({ to, search, hash, replace: true }) }`. Expect PASS. Commit.

### Task 3: Parts and styles

**Files:** new `apps/web/src/ui/{Page,List,Buttons,Segmented,Menu,Sheet,Status,Icon}.tsx`, `ui/index.ts`, `ui/ui.css`;
`styles.css`; `components/ui.tsx` re-exports `Sheet`, `Icon` and the loaders for pages not yet rebuilt

**Interfaces:** `Page({title, back?: {to, label}, actions?, children})`, `Section({header?, footer?, children})`,
`ListRow({title, detail?, value?, to? | onPress?, destructive?, trailing?})`, `SwitchRow({title, detail?, value, onChange})`,
`PickerRow({title, value, options: {value, label}[], onChange})`, `FieldRow({label, ...input props})`,
`Segmented({label, value, options, onChange})`, `Menu({label, items: {label, onPress, destructive?}[]})`,
`AppButton({kind: 'filled' | 'tonal' | 'plain' | 'destructive', ...button props})`,
`useConfirm(): (o: {title, message?, action, destructive?}) => Promise<boolean>`, `Loading`, `ErrorText`.

- [ ] Build them; `tsc`, lint and the existing e2e pass (old pages keep their layout with the new colors and type). Commit.

### Task 4: Settings

**Files:** `pages/Settings.tsx` split into `pages/settings/{index,Account,Tokens,People}.tsx`; `Webhooks.tsx`;
`fitness/FitnessSettings.tsx`; `e2e/web.spec.ts`, `e2e/oauth.spec.ts`, `e2e/fitness.spec.ts`

- [ ] Tests (e2e): revoking a token and signing out a device ask first, Cancel changes nothing; unknown page shows a way
      back; the weight unit under `/macro/settings` doesn't change the one under `/fitness/settings`. Expect FAIL.
- [ ] Implement with the parts. Everything the old pages could do stays. Expect PASS. Commit.

### Task 5: Sign in, and the server's own pages

**Files:** `pages/Login.tsx`; `apps/api/public/{link.css,link.html,consent.html}`; `e2e/signup.spec.ts`

- [ ] Grouped fields with visible labels and one filled button; the area's name as the title. The server's pages use the
      same colors, radius and buttons. Existing sign-in, sign-up and OAuth tests pass. Commit.

### Task 6: Accessibility, screenshots, docs

**Files:** new `e2e/a11y.spec.ts`; `web.tour.spec.ts`; `CLAUDE.md`

- [ ] Axe finds nothing serious or critical on every page of this part, light and dark, at both sizes. The tour takes
      390, 768 and 1,440 px, light and dark, plus more contrast and 200% text for Settings and sign in. Look at each.
- [ ] `CLAUDE.md`: the two areas, `apps/web/src/ui`, and which pages still follow DESIGN.md. Commit, review, PR.
