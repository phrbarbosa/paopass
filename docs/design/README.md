# PaoPass design

Design-thinking notes for the redesigned **web vault** (`apps/web`) and **browser extension** (`apps/extension`). They explain
_why_ the interface is the way it is, and every claim points at the code that implements it. When the code and these notes
disagree, the code wins: fix the note.

PaoPass is a self-hosted, zero-knowledge password manager for a family or a small team. One person runs the instance
(possibly under their own brand, see [visual-system.md](visual-system.md#white-label)); everyone else just wants their
passwords to be there. Most of them come from Proton Pass, from a browser's built-in manager, or from a notebook.

| Document                                       | What it answers                                                               |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| [personas.md](personas.md)                     | Who we design for, on which devices, and what success looks like for them     |
| [journeys.md](journeys.md)                     | The eight journeys that matter, step by step, with the friction that remains  |
| [heuristics.md](heuristics.md)                 | Nielsen's 10 heuristics applied to concrete screens, with honest gaps         |
| [accessibility.md](accessibility.md)           | WCAG 2.2 AA: contrast tests, keyboard model, screen readers, axe-core in e2e  |
| [visual-system.md](visual-system.md)           | Tokens, the OKLCH theme generator, typography, icons, components, white-label |
| [content-guidelines.md](content-guidelines.md) | Voice, microcopy rules, the pt-BR/en process and the glossary                 |

Related: [threat-model.md](../threat-model.md) (why the security steps exist), [crypto-spec.md](../crypto-spec.md),
[migrate-proton.md](../migrate-proton.md), [branding/README.md](../../branding/README.md),
[apps/extension/PERMISSIONS.md](../../apps/extension/PERMISSIONS.md).

## Design principles

The tension in every screen is the same: zero-knowledge security creates concepts (Secret Key, safety number, step-up
confirmation) that a password manager for families cannot make anyone study. These principles settle that tension the same
way every time.

### 1. Security without jargon

Every security concept appears once, at the moment it matters, in one plain sentence that says what it protects against.
Nothing is called by its cryptographic name.

- _Where:_ sign-up step 3 explains the Secret Key as "even if someone stole the server's database and guessed your master
  password, they couldn't open your vault without it" (`signup.secretKeyExplain` in
  [locales/en.ts](../../apps/web/src/lib/locales/en.ts)). Server and crypto errors are rewritten by `friendlyError()` in
  [lib/errors.ts](../../apps/web/src/lib/errors.ts) ("That Secret Key has a typo. Check each group against your Emergency
  Kit.").

### 2. The main action is one click (or one key) away

Copying a password and filling a login are the 95 % case; they must not need navigation.

- _Where:_ hovering or focusing a login row reveals copy-username / copy-password / copy-code buttons
  ([ItemList.svelte](../../apps/web/src/screens/items/ItemList.svelte)); "New item" is pinned at the top of the sidebar and
  bound to <kbd>N</kbd>; in the extension popup, matching logins sit under "This site" with a **Fill** button, and
  <kbd>Enter</kbd> in the search box fills the first match ([popup/App.svelte](../../apps/extension/entrypoints/popup/App.svelte)).

### 3. Nothing destructive without undo or confirmation

Reversible actions get **Undo**; irreversible ones get a confirmation that names the object and the consequence; actions an
attacker on an unlocked device would want get the master password again (step-up).

- _Where:_ "Move to Trash" shows a toast with **Undo** and the Trash keeps items 30 days
  ([Items.svelte](../../apps/web/src/screens/items/Items.svelte) `trash()`); "Delete forever" uses `confirmAction` with a red
  button; deleting an account or vault is two-stage (consequences, then master password via `withMasterPassword` in
  [lib/reauth.ts](../../apps/web/src/lib/reauth.ts)); the item editor registers a leave guard so Back or a sidebar click asks
  "Discard your changes?" ([router.svelte.ts](../../apps/web/src/lib/router.svelte.ts) `setLeaveGuard`).

### 4. Every screen has empty, loading and error states

A blank area is a bug. Lists explain why they are empty and offer the next step; remote data shows a skeleton; failures say
what to do and offer a retry.

- _Where:_ the item list distinguishes "Your vault is empty" (with **Import passwords** / **Add an item**), "Nothing matches"
  (with **Clear search**), empty Trash and empty Favorites; Settings → Security shows `Skeleton` while devices load;
  Aliases has a loading, an error-with-**Try again**, and a "not set up on this server" state
  ([Aliases.svelte](../../apps/web/src/screens/Aliases.svelte)); the public Send page has six explicit phases
  ([SendView.svelte](../../apps/web/src/screens/SendView.svelte)).

### 5. The instance address is always visible (anti-phishing)

With self-hosting, "which server am I typing my master password into?" is the phishing question. The answer is printed
as plain text wherever a secret is entered or carried.

- _Where:_ every auth screen prints `location.host` under the card ([AuthLayout.svelte](../../apps/web/src/screens/auth/AuthLayout.svelte));
  the sidebar shows the host under the brand name; the Emergency Kit has a **Server** field; a setup code for another origin is
  refused with "This code is for {origin}. Open that address to sign in." ([Welcome.svelte](../../apps/web/src/screens/auth/Welcome.svelte));
  the extension popup has a permanent "Connected server" strip, text only ([popup/App.svelte](../../apps/extension/entrypoints/popup/App.svelte)).
  _Gap:_ on phones the sidebar lives in the **More** drawer, so the host is not visible inside the vault (see
  [heuristics.md](heuristics.md#1-visibility-of-system-status)).

### 6. Accessible by default, and tested

WCAG 2.2 AA is a build property, not a review step: contrast is generated and unit-tested, and axe-core audits every screen in
the end-to-end run.

- _Where:_ `buildPalette()` in [packages/ui/src/themes.ts](../../packages/ui/src/themes.ts) nudges lightness until each pair
  meets its target, and [test/themes.test.ts](../../packages/ui/test/themes.test.ts) checks every preset and arbitrary brand
  colors; [e2e/axe.ts](../../apps/web/e2e/axe.ts) runs on 26 screens. Details in [accessibility.md](accessibility.md).

### 7. Works offline and on a phone

The vault is used on the sofa, on a phone, on bad Wi-Fi. Reading must keep working; writing must say why it can't.

- _Where:_ the service worker caches the app shell only ([public/sw.js](../../apps/web/public/sw.js)); a locked device unlocks
  from its local encrypted copy, and `backgroundSync()` failure shows "Offline — showing the copy saved on this device. Changes
  need a connection." ([Shell.svelte](../../apps/web/src/layout/Shell.svelte)); below 900 px the layout becomes list → detail
  with a bottom navigation bar, safe-area insets and 16 px inputs (no iOS zoom).

### 8. Private by construction, even in the UI

The interface itself must not leak: no secret in URLs, history, preferences, remote images or the clipboard for longer than
needed.

- _Where:_ routes carry only random item ids, never titles or search terms ([router.svelte.ts](../../apps/web/src/lib/router.svelte.ts));
  `localStorage` holds only theme, language and sort ([lib/storage.ts](../../apps/web/src/lib/storage.ts)); copied secrets are
  wiped after 30 s and on lock ([lib/clipboard.ts](../../apps/web/src/lib/clipboard.ts)); item avatars are coloured initials,
  not remote favicons ([Avatar.svelte](../../packages/ui/src/components/Avatar.svelte)); invite codes travel in the URL
  fragment, which never reaches server logs.

## How to use these documents

- Changing a screen: check the principle it touches and the journey it sits in; update the "remaining friction" rows you fix.
- Adding a string: follow [content-guidelines.md](content-guidelines.md) and run `node scripts/i18n-check.mjs`.
- Adding a color or a component: use tokens only ([visual-system.md](visual-system.md)); a new foreground/background pair
  needs a line in `themes.test.ts`.
- Adding a screen: add an `audit(page, "<screen>")` call to [e2e/vault.spec.ts](../../apps/web/e2e/vault.spec.ts).
