# Visual system

The look is quiet on purpose: warm neutrals, one accent, generous spacing, system fonts. A password manager is opened to do one
thing and closed; nothing should compete with the item the person came for. Everything below lives in
[packages/ui](../../packages/ui/src) and is shared by every screen of the web vault; the extension mirrors the tokens in
[apps/extension/lib/tokens.css](../../apps/extension/lib/tokens.css).

## Tokens

Colour tokens are a contract: components reference only these CSS custom properties, never a hex value (exceptions: QR codes are
always black on white, avatars use a fixed 8-hue `light-dark()` palette, and the print stylesheet forces black on white). The list
is `TOKENS` in [themes.ts](../../packages/ui/src/themes.ts).

| Token                                        | Meaning                                            | Typical use                                                            |
| -------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------- |
| `--bg`                                       | Page background                                    | Behind the detail pane and settings pages                              |
| `--surface`                                  | Raised surface (cards, sidebar, list pane, inputs) | `Section`, sidebar, text fields, secondary buttons                     |
| `--surface-2`                                | Recessed or hover surface                          | Hover rows, `.secret-code`, setup/verify panels                        |
| `--border`                                   | Hairline separators (decorative)                   | Row dividers, card borders                                             |
| `--border-strong`                            | Boundary of an interactive control (≥ 3 : 1)       | Inputs, selects, secondary buttons, theme cards                        |
| `--text`                                     | Body text (≥ 7 : 1)                                | Everything readable                                                    |
| `--muted`                                    | Secondary text (≥ 4.5 : 1)                         | Hints, metadata, counts, inactive nav                                  |
| `--accent` / `--accent-hover`                | Brand colour as a fill                             | Primary button, checked switch, current sign-up step                   |
| `--on-accent`                                | Text/icon on `--accent`                            | Primary button label                                                   |
| `--accent-soft`                              | Light tint of the accent                           | Selected row, current nav item, icon chips, focus halo, selection      |
| `--accent-text`                              | Accent as text on neutral backgrounds (≥ 4.5 : 1)  | Links, current bottom-nav item, link-style buttons                     |
| `--focus`                                    | Focus outline (= `accent-text`)                    | `:focus-visible`, focused input border                                 |
| `--danger` / `--on-danger` / `--danger-soft` | Destructive or error                               | Error text, red ghost buttons, danger confirm button, danger `Section` |
| `--ok` / `--ok-soft`                         | Success, "on", healthy                             | "On"/"Ready" badges, health score ≥ 90, done sign-up steps             |
| `--warn` / `--warn-soft`                     | Attention, not failure                             | Weak/reused alerts, policy banners, favourites star                    |
| `--overlay`                                  | Scrim behind modals and the drawer                 | `<dialog>::backdrop`, mobile drawer                                    |

Non-colour tokens (`packages/ui/src/base.css`):

| Group      | Tokens                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------- |
| Type scale | `--fs-xs` 12 px · `--fs-sm` 14 · `--fs-md` 16 · `--fs-lg` 18 · `--fs-xl` 22 · `--fs-2xl` 28 (all in rem)             |
| Spacing    | `--sp-1` 4 px · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 24 · `--sp-6` 32 · `--sp-7` 40 · `--sp-8` 48       |
| Radius     | `--radius-sm` 6 px (small buttons, nav links) · `--radius` 10 (controls, rows) · `--radius-lg` 14 (cards, auth card) |
| Elevation  | `--shadow` (cards on the auth screen, switch knob) · `--shadow-lg` (dialogs, menus, drawer)                          |
| Motion     | `--dur` 160 ms · `--ease` `cubic-bezier(0.2, 0, 0, 1)`; all disabled under `prefers-reduced-motion`                  |
| Sizing     | `--control-h` 40 px · `--sidebar-w` 248 px · `--safe-*` safe-area insets                                             |
| Fonts      | `--font` system UI stack · `--mono` system monospace stack (`font-variant-ligatures: none`)                          |

## Typography

- **System fonts only.** No web font is downloaded: nothing to fetch past the CSP (`font-src 'self'`), no layout shift, native
  rendering of accents for pt-BR.
- Body 16 px / 1.5. Headings weight 650, line-height 1.25, letter-spacing −0.01 em; `h1` 28 px on content pages, 22 px in list
  headers and auth cards.
- Labels 14 px weight 560; hints and errors 12 px; section labels in the sidebar are 12 px uppercase with 0.06 em tracking.
- Monospace is reserved for things people compare or retype: passwords when revealed, keys, codes, safety numbers, alias addresses.
  The TOTP code is split 3 + 3 (`880 211`), safety numbers in groups of 5, Secret Keys in dash-separated groups.
- `font-variant-numeric: tabular-nums` for counts in the sidebar so columns don't jitter.

## Layout

| Breakpoint | Layout                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ≥ 900 px   | Three columns: sidebar (248 px) · list pane (18–24 rem) · detail (content max 48 rem). Settings: index (20 rem) · section.                                                           |
| < 900 px   | One column. The list _or_ the detail is shown (`.detail-open`); a **Back** link appears; bottom navigation (Items, Generator, Health, Settings, More); the sidebar becomes a drawer. |
| ≤ 640 px   | Field rows stack label above value; two-column form grids collapse; page padding drops to 16 px.                                                                                     |
| ≤ 480 px   | Auth card padding shrinks.                                                                                                                                                           |

Content pages use `.page` (max 56 rem, centred) with `.page-head` (h1 + one muted sentence). Settings sections and tool pages are
stacks of `Section` cards.

## Themes

### The OKLCH generator

A theme is four numbers: accent **hue**, accent **chroma**, neutral **tint** (chroma of the greys, so they lean warm or cool), and a
**kind** (`normal` or `contrast`). `buildPalette(spec, mode)` derives all 21 colour tokens:

1. Neutrals are placed at fixed OKLCH lightness (light: `bg` 0.975, `surface` white, `surface-2` 0.952; dark: 0.17 / 0.205 / 0.245)
   with the theme's tint. OKLCH lightness is perceptually uniform, so every theme has the same visual weight.
2. Foregrounds start at a sensible lightness (e.g. light-mode `accent` 0.56, `text` 0.22) and `ensureContrast()` darkens (light) or
   lightens (dark) them in 0.01 steps until they reach their WCAG target against all three backgrounds (table in
   [accessibility.md](accessibility.md#1-colour-and-contrast-generated-then-unit-tested)).
3. Colours outside sRGB are gamut-mapped by lowering chroma while keeping lightness and hue (`oklchToHex`).
4. Status colours (danger 27°, ok 150°, warn 68–85°) use fixed hues so red always means the same thing whatever the brand.
5. `kind: "contrast"` switches to pure white/black backgrounds, solid borders and higher targets (15 : 1 body, 7 : 1 secondary).

`themeCss()` turns every allowed theme into `:root[data-theme="…"][data-mode="light|dark"]` blocks at build time
(`virtual:themes.css`); there is no runtime colour computation in the vault except the swatch previews in Settings → Appearance.

### Presets

| id         | Label (en / pt)                | Hue | Chroma | Character                                  |
| ---------- | ------------------------------ | --: | -----: | ------------------------------------------ |
| `amber`    | Amber / Âmbar                  |  62 |   0.15 | Default. Warm, bread-crust brown accent    |
| `ocean`    | Ocean / Oceano                 | 240 |   0.14 | Blue                                       |
| `forest`   | Forest / Floresta              | 152 |   0.13 | Green                                      |
| `graphite` | Graphite / Grafite             | 255 |   0.03 | Nearly grey, for people who dislike colour |
| `violet`   | Violet / Violeta               | 295 |   0.16 | Purple                                     |
| `contrast` | High contrast / Alto contraste | 262 |   0.20 | Pure black/white, AAA-level text           |

A brand can add a seventh theme, `brand`, from one hex colour (`brandTheme()`: hue taken from the colour, chroma clamped to
0.02–0.2, near-greys get a near-neutral tint).

### Light, dark, system — without a flash

Mode is `system` by default, with explicit `light` / `dark` overrides (Settings → Appearance, or the sun/moon button on auth screens,
which cycles system → dark → light).

The first paint must already be in the right theme, but the CSP forbids inline scripts. So the build emits a tiny external
**`/theme-boot.js`**, loaded synchronously in `<head>` before any CSS-dependent content ([apps/web/vite/brand.ts](../../apps/web/vite/brand.ts)
`themeBoot()`, referenced from [index.html](../../apps/web/index.html)). It:

1. reads `paopass:theme` and `paopass:mode` from `localStorage` (falling back to the brand default if the saved theme is no longer
   allowed);
2. sets `data-theme` and `data-mode` on `<html>` and updates `<meta name="theme-color">` (browser chrome colour per theme and mode);
3. listens to `prefers-color-scheme` and re-applies while the preference is `system`;
4. exposes `window.__paopassTheme.set(id, mode)`, which `setTheme()` / `setMode()` in
   [lib/theme.svelte.ts](../../apps/web/src/lib/theme.svelte.ts) call — no reload, the vault stays unlocked.

Without JavaScript, `:root` carries the default theme in light mode and a `prefers-color-scheme: dark` block switches it, so even the
`<noscript>` message is themed. The extension does the same with `lib/theme.ts`, caching the last choice in its own `localStorage`.

## Icons

- **Lucide** (ISC), imported per icon from the `lucide` package into a semantic map in
  [packages/ui/src/icons.ts](../../packages/ui/src/icons.ts) (~70 names: `key`, `vault`, `shield-check`, `fingerprint`…). Components use
  the semantic name, so swapping a glyph is a one-line change.
- Rendered by [Icon.svelte](../../packages/ui/src/components/Icon.svelte) as real SVG nodes from the icon's node list — never
  `innerHTML`, which Trusted Types would block anyway.
- 24-unit grid, stroke 2, `currentColor`; sizes 14–16 (inline, small buttons), 18 (default), 20 (bottom nav), 22–28 (headers,
  empty states), 40 (detail placeholder).
- Decorative by default (`aria-hidden`); pass `label` only when the icon is the sole carrier of meaning (e.g. the favourite star in a
  list row).
- Item types have fixed icons (`TYPE_ICON` in [lib/items.ts](../../apps/web/src/lib/items.ts)); logins show the title's initial instead,
  because many logins side by side are told apart by name, not by a repeated key glyph.

## Components

Web vault components are in `packages/ui/src/components`; app-specific ones in `apps/web/src/components`.

| Component                       | Use it for                                                                                                                                                                                                                                                                                                   | Don't                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `Button`                        | Actions with a text label. `primary`: the one main action of a view. `secondary`: other actions. `ghost`: Cancel/Back, low emphasis. `danger`: the confirm button of a destructive dialog. `danger-ghost`: entry point to a destructive flow. `loading` shows a spinner and disables. `href` renders a link. | Two primaries in one view; `danger` outside a confirmation             |
| `IconButton`                    | Compact repeated actions (copy, reveal, delete row, close). `label` is mandatory and becomes the tooltip; `pressed` for toggles.                                                                                                                                                                             | Primary actions; icons whose meaning isn't obvious without the tooltip |
| `TextField`                     | Any text input; `hint`, `error`, `multiline`, `mono`, `hideLabel` (keeps the label for screen readers), `end` slot                                                                                                                                                                                           | Placeholder as the only label                                          |
| `SecretField`                   | Passwords, PINs, CVV, keys: masked input with reveal, optional **Generate** and **Copy**                                                                                                                                                                                                                     | Values that aren't secret (they get monospace and masking for nothing) |
| `MasterPasswordField`           | Choosing a master password: strength, 12-char hint, breach check, passphrase suggestion                                                                                                                                                                                                                      | Entering an existing master password (use `SecretField`)               |
| `Field`                         | Read-only label/value rows in the item detail, with copy and reveal                                                                                                                                                                                                                                          | Editable values                                                        |
| `Select`                        | Choosing one of many (vault, sort, role, expiry)                                                                                                                                                                                                                                                             | Two or three options that fit on screen (use `Segmented`)              |
| `Segmented`                     | Two to four mutually exclusive options shown at once (Password / Passphrase, System / Light / Dark, import mode)                                                                                                                                                                                             | More than four options                                                 |
| `Checkbox`                      | Opt-in with an optional hint; acknowledgements ("I saved my Secret Key…", "The numbers match")                                                                                                                                                                                                               | Settings that take effect immediately (use `Switch`)                   |
| `Switch`                        | Immediate on/off of a thing (alias active)                                                                                                                                                                                                                                                                   | Form fields submitted later                                            |
| `Tabs`                          | Peer views of the same place (Sign in / Create account)                                                                                                                                                                                                                                                      | Navigation between pages                                               |
| `Section`                       | Grouping a settings or detail block: title, icon, one-sentence description, `actions` slot, `tone="danger"` for irreversible zones                                                                                                                                                                           | Wrapping a single control without a title                              |
| `Dialog`                        | Focused sub-tasks (move item, shortcut sheet, generator inside the editor)                                                                                                                                                                                                                                   | Confirmations (use `confirmAction`)                                    |
| `confirmAction` / `promptValue` | Yes/no confirmation or a single value (vault name, master password step-up) as a promise                                                                                                                                                                                                                     | Multi-field forms                                                      |
| `withMasterPassword`            | Step-up before sensitive server actions (sign out a device, invite, change roles, delete)                                                                                                                                                                                                                    | Actions that only remove access in an emergency (sign out all others)  |
| `Menu`                          | Secondary item actions behind ⋯ (Move, Duplicate, Move to Trash)                                                                                                                                                                                                                                             | The primary action                                                     |
| `showToast` / `Toaster`         | Result of an action; `action` for **Undo**                                                                                                                                                                                                                                                                   | Information the person must read later                                 |
| `EmptyState`                    | An empty list or missing object: icon, title, one sentence, the next action                                                                                                                                                                                                                                  | Loading (use `Skeleton`)                                               |
| `Skeleton` / `Spinner`          | Loading lists / inline progress                                                                                                                                                                                                                                                                              | Instant local operations                                               |
| `Strength`                      | Password strength (score 0–4, optional bits)                                                                                                                                                                                                                                                                 | Other progress                                                         |
| `Badge`                         | Short status words: `neutral`, `accent`, `ok`, `warn`, `danger`                                                                                                                                                                                                                                              | Interactive elements                                                   |
| `Avatar`                        | Item / person initial with a stable hue, or a type icon                                                                                                                                                                                                                                                      | Remote favicons (privacy)                                              |
| `Kbd`                           | Keyboard keys in hints and the shortcut sheet                                                                                                                                                                                                                                                                | —                                                                      |
| `Totp`                          | Live one-time code with countdown ring and copy                                                                                                                                                                                                                                                              | —                                                                      |
| `QrCode` / `QrScanner`          | Carrying a code between devices (setup code, invite, Send link, 2FA enrolment) / reading one                                                                                                                                                                                                                 | Anything that should stay on one screen                                |
| `QuickPrefs`                    | Language and light/dark before sign-in                                                                                                                                                                                                                                                                       | Inside the vault (Settings → Appearance)                               |

Utility classes in `base.css`: `.secret-code` (the single style for anything to copy or compare), `.stack` / `.stack-sm`, `.row` /
`.row-between`, `.grow`, `.truncate`, `.muted`, `.small` / `.xsmall`, `.mono`, `.sr-only`, `.skip-link`; and in `apps/web/src/app.css`:
`.page`, `.page-head`, `.rows`, `.row-item`, `.error-text`.

## White-label

Branding is applied **at build time** from `branding/custom/` (or `PAOPASS_BRAND_DIR`) by [apps/web/vite/brand.ts](../../apps/web/vite/brand.ts);
see [branding/README.md](../../branding/README.md) and [brand.schema.json](../../branding/brand.schema.json).

| A brand can change                                                                                                   | A brand cannot change                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name` (≤ 40 chars) and `shortName` (≤ 15): sidebar, page title, Emergency Kit title, sign-in heading, e-mail sender | Token names, layout, components, copy (strings are not themable)                                                                                 |
| `tagline` in en and pt (≤ 80): under the auth card                                                                   | The **"Powered by PaoPass"** line and the **Source code** link in Settings → About (AGPL-3.0 §13)                                                |
| `accent` (#rrggbb): adds the accessible `brand` theme                                                                | Contrast: the generator always enforces WCAG 2.2 AA; there is no way to ship a raw palette                                                       |
| `themes` (`"all"` or a list) and `defaultTheme`: which themes users may pick                                         | Users' freedom to choose light, dark or system mode, and any allowed theme                                                                       |
| `icon.svg` and `logo.svg`: app icon, favicon, maskable PNGs, sidebar and kit logo                                    | SVG content: only an allowlist of elements/attributes, local `#refs`, ≤ 64 KiB; scripts, entities, `foreignObject`, external URLs fail the build |
| `iconBackground`: maskable icon background                                                                           | The Content-Security-Policy (`default-src 'none'`, no inline script/style, Trusted Types) — nothing brand-related is fetched at runtime          |
| `supportUrl` (https only): a **Help** section in About                                                               | `sourceUrl` must stay a valid https URL (defaults to upstream; set it to your fork if you modified the code)                                     |

Invalid `brand.json` (unknown keys, control characters, `<` `>`, bad colours, a default theme not in the list) fails the build:
"fail closed" is the design, so a typo can never become an XSS or a broken theme in production.

The **extension is not white-labelled**: it ships once per store as "PaoPass", with the six presets and no `brand` theme. It shows the
connected server and the instance name reported by the server, which is how a branded family recognises its own instance.
