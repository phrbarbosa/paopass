# PaoPass extension permissions

PaoPass is a zero-knowledge password manager for a self-hosted PaoPass server. This page
explains every permission in the manifest (`wxt.config.ts`) for store review and for users.
The extension sends no data anywhere except the PaoPass server the user configured, and it
collects no analytics.

## Required permissions

| Permission                | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `storage`                 | `storage.local`: the server address and user settings (auto-lock, theme, language); the encrypted vault state lives in the extension's IndexedDB. `storage.session`: while unlocked, the Account Key, pending "save login?" offers and the times of recent login submissions per tab (for their rate limit), so the session survives the MV3 service worker being suspended. Session storage lives in memory only, is wiped when the browser closes, and is restricted to `TRUSTED_CONTEXTS` (no content scripts). |
| `alarms`                  | The auto-lock timer and the 30-second clipboard clear must fire even if the service worker was suspended in the meantime.                                                                                                                                                                                                                                                                                                                                                                                          |
| `clipboardWrite`          | "Copy password / code" is performed by the background (an offscreen document on Chrome, the background page on Firefox), so the clipboard can still be cleared after the popup closes.                                                                                                                                                                                                                                                                                                                             |
| `webNavigation`           | Lists the frames of a tab with their browser-reported URLs. Autofill uses it to fill only frames whose origin matches the saved login and whose top-level site matches (a hostile page that embeds the real login page in an iframe gets nothing without explicit confirmation).                                                                                                                                                                                                                                   |
| `idle`                    | Locks the vault when the operating system locks the screen, and after the configured period of inactivity.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `offscreen` (Chrome only) | The MV3 service worker has no DOM and cannot touch the clipboard; a hidden offscreen document (reason `CLIPBOARD`) writes the copied secret and clears it 30 seconds later.                                                                                                                                                                                                                                                                                                                                        |
| Host access `<all_urls>`  | The content script runs on web pages to detect login, sign-up, one-time-code, card and address fields, to show the PaoPass icon and menu next to them, and to notice a submitted login to offer saving it. It never fills anything on page load: only after the user picks an item in the PaoPass menu or popup, or presses the shortcut. The background also contacts the user's own PaoPass server.                                                                                                              |

## Optional permission

| Permission      | Why                                                                                                                                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clipboardRead` | Requested only if the user enables "Only clear the clipboard if it still holds what PaoPass copied" in Settings. It lets the 30-second clear check (by hash) that the clipboard was not changed by the user, so it never wipes something else. |

## Web-accessible resource

`inline.html` is the in-page menu. The content script shows it inside an iframe in a closed
shadow root, so the page can neither read nor restyle it. On Chrome it is served with
`use_dynamic_url`, so its URL changes every browser session. The page only works with a
one-time token that the content script hands it via `postMessage` with the extension origin as
explicit target.

## Not requested

- `tabs`: host access already exposes the URL of the active tab to the popup.
- `scripting`, `activeTab`: the content script is declared in the manifest; nothing is
  injected on demand.
- `cookies`, `history`, `webRequest`, `downloads`, `notifications`: not used.
