# Accessibility

Target: **WCAG 2.2 level AA** for the web vault, the public Send page and the extension UI. The approach is to make the
accessible thing the default thing — generated colours, shared components, a global keyboard model — and then to check it
automatically on every run. Paths are relative to the repository root.

## 1. Colour and contrast: generated, then unit-tested

All colours are semantic tokens (see [visual-system.md](visual-system.md#tokens)). They are not picked by hand: `buildPalette()` in
[packages/ui/src/themes.ts](../../packages/ui/src/themes.ts) starts from an OKLCH lightness for each token and calls
`ensureContrast()` ([color.ts](../../packages/ui/src/color.ts)), which moves lightness one step at a time until the colour meets its
target against **every** background it can appear on (`bg`, `surface`, `surface-2`). This works for any brand colour, so a
white-label owner cannot produce an inaccessible theme.

[packages/ui/test/themes.test.ts](../../packages/ui/test/themes.test.ts) asserts these pairs for the 6 presets × 2 modes and for 12
arbitrary brand colours (pure red, yellow, green, cyan, blue, magenta, white, black, light grey, mid grey, ochre, iOS blue) × 2 modes
— 39 tests, run with `pnpm --filter @paopass/ui test`:

| Foreground             | Background(s)                         | Normal theme | High contrast | Why                                            |
| ---------------------- | ------------------------------------- | -----------: | ------------: | ---------------------------------------------- |
| `text`                 | `bg`, `surface`, `surface-2`          |        7 : 1 |        15 : 1 | Body text (AAA-level on purpose: long reading) |
| `muted`                | `bg`, `surface`, `surface-2`          |      4.5 : 1 |         7 : 1 | Hints, metadata, secondary labels              |
| `accent-text`          | `bg`, `surface`, `surface-2`          |      4.5 : 1 |         7 : 1 | Links, current nav item, link-style buttons    |
| `focus`                | `bg`, `surface`, `surface-2`          |        3 : 1 |         3 : 1 | Focus ring (1.4.11, 2.4.13)                    |
| `border-strong`        | `bg`, `surface`, `surface-2`          |        3 : 1 |       4.5 : 1 | Input borders identify controls (1.4.11)       |
| `danger`, `ok`, `warn` | `bg`, `surface`, `surface-2`          |      4.5 : 1 |       4.5 : 1 | Status text, strength label, health score      |
| `on-accent`            | `accent`                              |      4.5 : 1 |         7 : 1 | Primary button label                           |
| `on-danger`            | `danger`                              |      4.5 : 1 |       4.5 : 1 | Destructive button label                       |
| `text`                 | `accent-soft`                         |      4.5 : 1 |       4.5 : 1 | Selected row / current nav item                |
| `text`                 | `danger-soft`, `ok-soft`, `warn-soft` |      4.5 : 1 |       4.5 : 1 | Banners and tinted alerts                      |

The extension has its own token file ([apps/extension/lib/tokens.css](../../apps/extension/lib/tokens.css)) with an equivalent test
(`apps/extension/test/tokens.test.ts`): text, muted, accent, danger, ok, warn ≥ 4.5 : 1 on the three backgrounds; `on-accent` ≥ 4.5 : 1
on `accent` and `accent-hover`; border and focus ≥ 3 : 1.

**Pairs that are used but not asserted** (computed for the presets while writing this):

| Pair                           | Where it appears                                          | Lowest preset value  | Status                                     |
| ------------------------------ | --------------------------------------------------------- | -------------------- | ------------------------------------------ |
| `muted` on `accent-soft`       | Subtitle of the selected item row (`ItemList.svelte`)     | 5.11 (violet, light) | Passes; add to the test                    |
| `accent-text` on `accent-soft` | Icons in the current nav item, `Section` and `EmptyState` | 4.36 (forest, light) | Passes 3 : 1 for icons; would fail as text |
| `on-accent` on `accent-hover`  | Primary button hover                                      | 6.73 (ocean, light)  | Passes; add to the test                    |

Colour is never the only signal: the strength meter prints its label ("Weak", "Strong"), badges carry words ("Off", "Read only",
"In 3 breaches"), invalid fields add `aria-invalid` and a text error, the health score is a number.

## 2. Keyboard model

Everything is reachable with Tab in DOM order; custom widgets implement the WAI-ARIA keyboard patterns. A **Skip to content** link is
the first focusable element in the vault (`apps/web/src/layout/Shell.svelte`), and `:focus-visible` draws a 2 px `--focus` outline with a 2 px
offset on every element (`packages/ui/src/base.css`).

### Global shortcuts (item screens: All items, Favorites, a vault, Trash)

Defined in `apps/web/src/screens/items/Items.svelte` and `ItemDetail.svelte`; listed in the in-app sheet (<kbd>?</kbd> or the keyboard icon).
Single-key shortcuts are ignored while focus is in an input, textarea, select or `contenteditable`.

| Keys                                         | Action                                      | Notes                                                                              |
| -------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd> | Focus search (Ctrl K also selects the text) | Ctrl K works while typing; <kbd>⌘</kbd> on macOS                                   |
| <kbd>↑</kbd> <kbd>↓</kbd>                    | Move through the item list                  | Only while focus is in the list; scrolls the row into view                         |
| <kbd>Enter</kbd>                             | Open the focused item                       | Native link behaviour                                                              |
| <kbd>N</kbd>                                 | New item (login by default)                 | Not in Trash                                                                       |
| <kbd>E</kbd>                                 | Edit the open item                          | Not for read-only or trashed items, not while a dialog is open                     |
| <kbd>Esc</kbd>                               | Close the detail pane / cancel the editor   | Editor asks before discarding changes                                              |
| <kbd>?</kbd>                                 | Show the shortcut sheet                     |                                                                                    |
| <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>L</kbd>  | Lock now                                    | Doesn't collide with the extension's <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> |

### Widgets

| Widget                          | Keys                                                                                                                                                                                                   | Implementation                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Radio group (`Segmented`)       | Roving tabindex (only the checked option is tabbable); arrows move and select; wraps                                                                                                                   | `packages/ui/src/components/Segmented.svelte`     |
| Tabs (Sign in / Create account) | Arrows, <kbd>Home</kbd>, <kbd>End</kbd>; automatic activation; one tab stop                                                                                                                            | `Tabs.svelte`                                     |
| Menu (⋯ on an item)             | Opens with focus on the first item; arrows wrap; <kbd>Esc</kbd> closes and returns focus to the button; outside click closes                                                                           | `Menu.svelte`                                     |
| Dialog                          | Native `<dialog>.showModal()`: background is inert (focus contained by the browser); first field or first action button gets focus; <kbd>Esc</kbd>, backdrop or ✕ close and return focus to the opener | `Dialog.svelte`                                   |
| Confirm / prompt                | Promise-based `confirmAction()` / `promptValue()` on top of `Dialog`; Enter submits                                                                                                                    | `confirm.svelte.ts`, `ConfirmHost.svelte`         |
| Mobile drawer (**More**)        | Focus moves to the first link; Tab / Shift-Tab wrap inside; <kbd>Esc</kbd> or scrim closes                                                                                                             | `apps/web/src/layout/Shell.svelte`                |
| Switch                          | Space / Enter toggles (`<button role="switch">`)                                                                                                                                                       | `Switch.svelte`                                   |
| Extension popup                 | <kbd>/</kbd> search, arrows through rows (↑ from the first row returns to search), <kbd>Enter</kbd> in search fills/opens the first result, <kbd>Esc</kbd> backs out, clears the search, then closes   | `apps/extension/entrypoints/popup/App.svelte`     |
| Extension in-page menu          | Focus lands on the first option when the frame gets focus; arrows wrap; <kbd>Esc</kbd> closes                                                                                                          | `apps/extension/entrypoints/inline/Inline.svelte` |

## 3. Screen readers

- **Route changes** move focus to the new page's `<h1>` (`tabindex="-1"`, no visible outline) so the page name is announced
  (`Shell.svelte`); opening an item from outside the list focuses its `<h2>`, but arrowing through the list does not steal focus
  (`ItemDetail.svelte`).
- **Live regions** for toasts: success/info go to a `role="status"` `aria-live="polite"` region, errors to a separate `role="alert"`
  assertive region, so errors interrupt and the rest waits (`Toaster.svelte`). Inline form errors use `role="alert"`; lock reasons and
  the offline banner use `role="status"`.
- **Current location**: `aria-current="page"` on sidebar, bottom-nav and settings links; `aria-current="step"` on the sign-up step
  indicator; `aria-current="true"` on the selected item row.
- **Icon buttons** always have a label, used for both `aria-label` and the tooltip (`IconButton.svelte`), and labels name the object:
  "Copy password of Netflix", "Remove website 2", "Delete the account of ana@…". Decorative icons are `aria-hidden`; meaningful ones
  take `label` and become `role="img"` (`Icon.svelte`).
- **Secrets**: masked values are announced as "Password: ••••••••", reveal buttons are toggle buttons (`aria-pressed`), and the TOTP
  code is `aria-live="off"` with a visually hidden "_n_ seconds left" so it doesn't chatter every second (`Field.svelte`, `Totp.svelte`).
- **Forms**: every input has a `<label>` (visually hidden where the design omits it, e.g. search, filters); hints and errors are tied with
  `aria-describedby`; invalid fields get `aria-invalid`.
- Other roles: strength meter `role="meter"` with `aria-valuenow`; `Skeleton` is `role="status"` labelled "Loading…"; QR codes are
  `role="img"` with a description of what they encode; avatars are `aria-hidden` (the title is next to them).
- **Language**: `<html lang>` switches between `en` and `pt-BR` with the UI language, so speech synthesis uses the right voice.

## 4. Motion, text size and touch

- **Reduced motion**: `@media (prefers-reduced-motion: reduce)` in `packages/ui/src/base.css` neutralises all animations and
  transitions (drawer slide, skeleton shimmer, spinners, hovers). The extension stylesheets declare no animations or transitions.
- **16 px base**: `body` and every text input use `--fs-md` (1 rem). Inputs at 16 px stop iOS Safari from zooming on focus;
  `text-size-adjust: 100%` stops landscape inflation. All sizes are in `rem`, so browser zoom and OS text size scale the whole UI.
- **Reflow**: the layout collapses to one column below 900 px (list → detail, settings index → section) and the e2e suite asserts
  the sign-in screen at 360 px wide has no horizontal scroll.
- **Touch targets**: controls are 40 px (`--control-h`), small icon buttons and small buttons 32 px, large buttons 48 px, bottom-nav
  items ≥ 56 px tall. All exceed the 24 × 24 px minimum of 2.5.8; not all reach the 44 px recommended for comfort.
- **Safe areas**: `env(safe-area-inset-*)` padding on the sidebar, drawer and bottom bar (`viewport-fit=cover`).

## 5. Automated audits: axe-core on every screen

[apps/web/e2e/axe.ts](../../apps/web/e2e/axe.ts) runs `@axe-core/playwright` with the tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`,
`wcag22aa` and `best-practice` after a 150 ms settle. [apps/web/e2e/vault.spec.ts](../../apps/web/e2e/vault.spec.ts) calls it at each
step of the owner journey and in a phone-size test — **38 screens**: sign-up-account, welcome-sign-in, emergency-kit, import, import-preview, items-list, item-detail, item-new, generator-dialog, trash-empty, unlock, aliases, settings, settings-security, extension-install, extension-setup-code, settings-data, settings-family, settings-about, settings-account, share-vault, vault-unverified, verify-owner, verify-owner-mismatch, two-factor-enrol, sign-in-two-factor, settings-security-full, send-create, send-public, settings-activity, health, settings-appearance-dark, settings-appearance-pt, recover, phone-welcome, extension-install-signed-out, extension-installed, extension-none.

The same helper file has `watchCsp()`, which collects Content-Security-Policy and Trusted Types violations from the console; the test
fails if any appear in the vault or on the public Send page.

| Variable     | Effect                                                                           |
| ------------ | -------------------------------------------------------------------------------- |
| `AXE_OUT`    | Directory where one JSON per screen is written (`{ screen, url, violations[] }`) |
| `AXE_STRICT` | When set, any violation fails the test                                           |

**Where results go.** `pnpm run ci:full` runs the `e2e` stage of [scripts/ci/run.mjs](../../scripts/ci/run.mjs), which empties and
fills `reports/axe/` and summarises "_n_ screens audited, _m_ WCAG violations" in `reports/summary.json`. `reports/` is gitignored,
so results are per machine. At the time of writing, the latest run of the redesigned UI (`reports/axe-dev/`) has **38 screens, 0
violations**; `reports/axe/` still holds an older pre-redesign run (different screen names, contrast/landmark findings) and should be
regenerated before it is quoted.

Run locally:

```sh
mkdir -p reports/axe && AXE_OUT="$PWD/reports/axe" AXE_STRICT=1 pnpm --filter @paopass/web run e2e
```

**Not covered by axe today:** empty Favorites, the editor for non-login item types,
the 404 page, the mobile drawer, the print view of the Emergency Kit, and the whole extension (popup and in-page menu; the extension
e2e in `apps/web/e2e-ext/` tests autofill, not accessibility).

## 6. Known gaps

| Gap                                                                                                                                                                                     | Where                                                                  | WCAG                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------- |
| Item-type, theme and import-source pickers are `role="radio"` buttons with no roving tabindex or arrow keys                                                                             | `ItemEditor.svelte:204`, `Appearance.svelte:20`, `Import.svelte:122`   | 2.1.1 (pattern), 4.1.2 |
| Focus is not returned when a `Dialog` is closed by its parent (e.g. **Cancel** in "Move to another vault") or when `ConfirmHost` unmounts after a button press; focus falls to `<body>` | `packages/ui/src/components/Dialog.svelte:39`, `ConfirmHost.svelte:26` | 2.4.3                  |
| Closing the mobile drawer doesn't return focus to the **More** button                                                                                                                   | `apps/web/src/layout/Shell.svelte:33–52`                               | 2.4.3                  |
| Toasts (including **Undo**) disappear after 4–8 s and don't pause on hover/focus                                                                                                        | `packages/ui/src/toast.svelte.ts:25`                                   | 2.2.1                  |
| Every alias row's switch is named "Active", with nothing identifying the alias                                                                                                          | `apps/web/src/screens/Aliases.svelte:133`                              | 2.4.6                  |
| The generator's output is `aria-live="polite"`: dragging the length slider announces a new password per step                                                                            | `apps/web/src/components/GeneratorPanel.svelte:56`                     | —                      |
| Bottom-nav labels are 0.7 rem (11.2 px)                                                                                                                                                 | `apps/web/src/layout/BottomNav.svelte:44`                              | — (legibility)         |
| Quick-copy buttons are unreachable on touch devices                                                                                                                                     | `apps/web/src/screens/items/ItemList.svelte:150`                       | —                      |
| The masked value is a `<span aria-label>` with no role; some screen readers ignore `aria-label` on generic elements                                                                     | `packages/ui/src/components/Field.svelte`                              | 4.1.2                  |
| Untested colour pairs (see §1)                                                                                                                                                          | `packages/ui/test/themes.test.ts`                                      | 1.4.3                  |
| Extension UI is not audited by axe                                                                                                                                                      | `apps/web/e2e-ext/`                                                    | —                      |
