# Nielsen's 10 heuristics, applied

For each heuristic: how the redesign addresses it (concrete screens and components), then the gaps we know about. Paths are
relative to `apps/web/src/` unless they start with `apps/` or `packages/`.

## 1. Visibility of system status

**How**

- Lock state is explained, not just shown: `Unlock.svelte` says "Locked after a period of inactivity.", "Locked because the
  window was hidden." or "Your session ended. Unlock to sign in again."
- Connectivity and policy are app-wide banners in `layout/Shell.svelte`: offline copy in use, admin-required 2FA, items hidden
  after a failed integrity check (`integrity.explain`).
- Every async action has a state: `Button loading` (spinner + `aria-busy`), `Skeleton` for remote lists, a progress bar during
  import, "Checked _n_ of _total_" during the breach check, the TOTP countdown ring.
- Every user action ends in a toast (`run()` / `attempt()` in `lib/errors.ts` never let an action fail silently).
- Counts everywhere a person might wonder "did it work?": sidebar counts per vault, "_n_ items" under each list title, import
  preview, "Opened _n_ of _max_" for Sends, recovery codes left.
- The connected server is visible: auth screens, the sidebar header, the extension popup strip.

**Gaps**

- On phones (< 900 px) the sidebar, and therefore the host name and the **Lock** button, live in the **More** drawer; inside the
  vault the server is not visible without opening it (`layout/Sidebar.svelte:54`).
- Settings → Account doesn't show which server or how many devices are signed in; those are spread over About and Security.

## 2. Match between system and the real world

**How**

- Everyday words for crypto objects: _Emergency Kit_, _Recovery Kit_, _safety number_, _one-time code_, _secure send_; see the
  glossary in [content-guidelines.md](content-guidelines.md#glossary).
- Physical metaphors where they help: the kit is a printable sheet with a blank line for the master password "only if you keep
  this on paper"; the Trash keeps things 30 days.
- Sharing access uses people's words: **Can edit** / **Can view**, not write/read roles.
- Card numbers are typed in groups of 4 and the brand (Visa, Mastercard, Elo, Hipercard…) is recognised as you type
  (`ItemEditor.svelte`), matching the physical card.
- Import instructions name the exact menus of the source app (`import.howProton`, `import.howBrowser`).

**Gaps**

- The default vault is created as "Personal" by `packages/core` and is not localised; pt-BR users see an English vault name.
- Import warnings come from `packages/core/src/import/*` in English and mention "R2" (shown verbatim in `Import.svelte:180`).
- The account-deletion text says "Sends" while the screen is called "Secure send" (`account.deleteWarn`).

## 3. User control and freedom

**How**

- Undo for the most common destructive action (Move to Trash → toast with **Undo**, 8 s; the Trash itself keeps items 30
  days and has **Restore**).
- History-API routing: Back, refresh and deep links work on every screen (`lib/router.svelte.ts`); the editor's leave guard
  intercepts Back with "Discard your changes?" / **Keep editing** instead of losing work or trapping the user.
- <kbd>Esc</kbd> closes the detail pane, cancels the editor (with the same guard), closes dialogs, menus, the mobile drawer and the
  in-page extension menu.
- Every multi-step flow has **Back**: sign-up steps, the 2FA code screen, recovery ("Back to sign in").
- The 2FA step at sign-in can be cancelled back to the form.

**Gaps**

- The extension popup's **Sign out** (locked screen and Settings) runs without confirmation, although signing back in needs the
  Secret Key (`apps/extension/entrypoints/popup/App.svelte:453`, `:838`). The web vault asks first (`settings/Account.svelte`).
- Toasts auto-dismiss (4 s info, 7 s error, 8 s with **Undo**) and do not pause on hover or focus; a slow keyboard or screen-reader
  user can miss **Undo** (`packages/ui/src/toast.svelte.ts:25`). The Trash remains as the real safety net.

## 4. Consistency and standards

**How**

- One component library for the web vault (`packages/ui`): `Button` variants (primary / secondary / ghost / danger /
  danger-ghost), `Section` cards, `Field` rows, `SecretField` with the same reveal / generate / copy affordances everywhere.
- One display style for anything the person must copy or compare (`.secret-code`: monospace, dashed border, `user-select: all`):
  Secret Key, recovery key, setup code, safety number, invite link, Send link.
- Platform conventions: `<dialog>` for modals, `role="tablist"` for Sign in / Create account, `role="switch"` for alias on/off,
  `autocomplete` tokens (`current-password`, `new-password`, `one-time-code`) so password managers and OS keyboards behave.
- The same theme presets, names and token names in the web vault and the extension.

**Gaps**

- <kbd>Ctrl Shift L</kbd> means **Lock now** in the web vault (`screens/items/Items.svelte:148`) and **Autofill** in the extension
  (`apps/extension/wxt.config.ts:51`); browser commands take precedence, so the vault shortcut silently does something else when
  the extension is installed.
- Three "pick one" card grids are `role="radio"` buttons without roving focus or arrow keys (item type in `ItemEditor.svelte:204`,
  theme in `settings/Appearance.svelte:20`, source in `Import.svelte:122`), while `Segmented` implements the full pattern.
- The extension popup is hand-styled (`popup.css`, `lib/tokens.css`) rather than built from `packages/ui`; its generator, theme
  picker (a `<select>`) and dialogs look and behave differently from the web vault.
- "Sign out" is _Sair_ for this device and _Desconectar_ for other devices in pt-BR.

## 5. Error prevention

**How**

- Master password: minimum 12 characters, confirmation field, breach check before accepting, **Generate** for a strong
  passphrase; no composition rules that push people to `Password1!`.
- Secret Key and setup codes have a checksum / prefix check with specific messages; a setup code for another origin is refused.
- Sharing is gated by **The numbers match**; moving an item warns "People with access to the destination vault will see this
  item."; changing an item's type warns when fields would be cleared.
- New items go to the vault being viewed, else Personal — never a guessed shared vault (`targetVault` in `Items.svelte`).
- Exporting unencrypted JSON is a red ghost button behind a warning (`export.plainWarn`); the encrypted export is the primary.
- The item editor's **Save** stays disabled while the one-time-code setup key is invalid, with a hint on what to paste
  (`totpError` in `ItemEditor.svelte`).
- Extension: no fill on page load; cross-site / insecure-frame confirmation; buttons disabled until the in-page menu has been
  visibly unobstructed for 400 ms (anti-clickjacking).

**Gaps**

- The safety-number check is a self-declared checkbox.
- Re-importing the same file creates duplicates without a warning.
- **Empty Trash** skips items in read-only vaults but still reports "Trash emptied" (`Items.svelte:138`).

## 6. Recognition rather than recall

**How**

- The keyboard-shortcut sheet is one key away (<kbd>?</kbd>) and has a visible button (keyboard icon) next to the filters; the
  search box shows its <kbd>/</kbd> hint.
- Sign-in fields carry their own reminders: "Only needed on a new device. It's in your Emergency Kit (PP1-…)."; the recovery field
  says "Starts with PPR1- and is printed on your Recovery Kit."
- Settings index lists what each section contains ("Auto-lock, two-factor, recovery, devices").
- The detail view shows type, vault and folder; avatars give each item a stable colour and initial.
- The extension popup puts logins for the current site first, so nobody has to remember the item's title.

**Gaps**

- The Secret Key hint on the sign-in form says "Only needed on a new device" although the field is required and the form is,
  by definition, a new device (`screens/auth/Welcome.svelte:257`).
- Sends created in another tab are listed as "Link a1b2c3" because their titles are encrypted inside the link.

## 7. Flexibility and efficiency of use

**How**

- Keyboard model: <kbd>/</kbd> or <kbd>Ctrl K</kbd> search, <kbd>↑</kbd><kbd>↓</kbd> through the list, <kbd>Enter</kbd> open,
  <kbd>N</kbd> new, <kbd>E</kbd> edit, <kbd>Esc</kbd> close, <kbd>?</kbd> help; the popup has <kbd>/</kbd>, arrows, <kbd>Enter</kbd> to
  fill the first match, <kbd>Esc</kbd> to back out or close.
- Quick copy on list rows for username / password / code without opening the item.
- Accelerators for setup: invite links pre-fill sign-up; setup codes replace typing the Secret Key; the Emergency Kit lands on
  Import.
- Preferences remembered per device: sort order, generator options, theme, language, auto-lock.

**Gaps**

- Quick copy is removed on touch screens (`@media (hover: none)`, `screens/items/ItemList.svelte:150`), so the most common phone
  task takes an extra tap and a page change.
- The extension popup creates and edits **logins only**; cards are read-only, other types say "Open the web vault to see this
  item."
- No QR scanning where `BarcodeDetector` is missing (desktop Windows/Linux, Firefox, Safari); the setup code must be pasted
  (`canScanQr()` in `lib/platform.ts`). The popup has no setup-code path at all.
- No bulk actions (multi-select move / delete).

## 8. Aesthetic and minimalist design

**How**

- Two-pane list/detail with a single primary action per screen (accent-coloured **New**, **Edit**, **Save**, **Share**…); destructive
  actions are ghost red, never primary.
- Optional fields stay out of the way: folder "Optional, to group items."; custom fields under "More fields"; attachments only when
  present or editable.
- Explanations are one sentence under a section title (`Section description`), not paragraphs.
- The detail view shows only filled fields; empty rows are dropped.

**Gaps**

- Settings → Security stacks six sections (auto-lock, 2FA, security keys, master password, Recovery Kit, devices) on one page; the
  urgent "lost device" action is last.
- Settings has two `<h1>` on desktop (index and section, `settings/Settings.svelte:34` and `:52`).

## 9. Help users recognize, diagnose, and recover from errors

**How**

- `friendlyError()` maps every API / crypto / browser error to one actionable sentence: rate limit ("Wait a few minutes and try
  again"), conflict ("This changed on another device. Your view was refreshed; please try again."), unreachable server, blocked by
  the browser, quota, invite expired.
- Field errors sit under the field (`TextField error`, `aria-invalid`, `role="alert"`); form errors above the submit button.
- Escalating help: three wrong unlocks add "Check Caps Lock and the keyboard layout."
- A save conflict keeps the editor's context and asks to review the latest version.
- The public Send page has a specific screen for incomplete links, expired/used links and an unreachable server.

**Gaps**

- From **Unlock** there is no route to the Recovery Kit (`screens/auth/Unlock.svelte:76`); the only exit forgets the device.
- `friendlyError()` falls back to the raw server message for unmapped `ApiError`s.

## 10. Help and documentation

**How**

- Help is inline and contextual: section descriptions, field hints, the import steps per source, the shortcut sheet.
- Settings → About links to the source code, `security.txt`, and the brand's `supportUrl` when the owner sets one.
- The extension explains every permission in [PERMISSIONS.md](../../apps/extension/PERMISSIONS.md); migration has its own guide
  ([migrate-proton.md](../migrate-proton.md)).

**Gaps**

- No in-app link to `migrate-proton.md` or the self-hosting guide; the Proton alias and passkey caveats live only in that document.
- No first-run tour of the vault after import; the empty states do most of that job.
