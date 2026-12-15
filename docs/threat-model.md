# PaoPass threat model

This document says what PaoPass protects against, what it does not, and why. The
cryptographic constructions are specified in [crypto-spec.md](crypto-spec.md).

## Assets

1. Vault contents: passwords, notes, cards, identities, TOTP secrets, passkeys, attachments.
2. The master password and the Secret Key.
3. Account integrity: who can read or change which vault.
4. Availability of the vault.

## Actors and trust

| Actor                                                                             | Trusted for                                                                                                                 | Not trusted for                                                                                        |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Your device, browser, and whoever builds your extension                           | everything (if they are compromised, so is the vault)                                                                       | —                                                                                                      |
| The PaoPass server (Worker) and its operator                                      | availability, storing data, routing alias mail; **the code of the web vault**                                               | confidentiality or integrity of vault data in the extension, or in a web vault that served honest code |
| Cloudflare (TLS termination, D1, R2, logs)                                        | availability; **the code of the web vault** (it serves it)                                                                  | confidentiality or integrity of vault data, as for the server                                          |
| Whoever holds the signing credentials (the operator's addons.mozilla.org API key) | **the code of every Firefox extension of the instance and its updates** (Mozilla signs what they upload for that add-on ID) | — (the server and Cloudflare only host the signed packages: they can't sign one)                       |
| Other members of your instance                                                    | what you explicitly share with them                                                                                         | anything else                                                                                          |
| Network attacker                                                                  | nothing                                                                                                                     | —                                                                                                      |

## Attacks and mitigations

### Server database leak (D1 dump, backups, Cloudflare insider)

- Items, item keys, vault keys and private keys are ciphertext.
- The OPAQUE registration record plus every wrapped key depend on the master password **and**
  the 128-bit Secret Key (crypto-spec §3.3). An offline guessing attack must guess both; the
  Secret Key alone is 2^128 work. This two-secret design comes from 1Password (which pairs it
  with SRP); designs that derive everything from the password alone (Bitwarden's PBKDF2/Argon2
  hash, plain SRP) can be attacked offline with password guesses.
- What leaks: e-mail addresses, number/size/timestamps of items, which users share which
  vaults, alias addresses and destination e-mails, IP addresses in the audit log.

### Malicious or compromised server

- Cannot learn the password: OPAQUE never transmits a password-equivalent.
- Cannot make a client use a vault key of its choosing for your personal vault and for shared
  vaults whose owner's safety number you confirmed on this device; a shared vault from an owner
  you have not confirmed is read-only until you do. Keys of vaults you own are wrapped with your
  Account Key; keys of vaults shared with you must match a commitment in the owner-signed
  manifest, whose owner entry must carry the safety number of the keys that verified it; the
  personal vault id is inside your encrypted account bundle; vault owner/kind and owners' keys
  are pinned. A server can still show you a vault "shared" by an account it controls (or by a
  real person, with keys it substituted); you can read it, but nothing is saved into it until
  you compare the owner's safety number with them, and that comparison is what exposes the
  substitution. An invite link carries the inviter's safety number in its `#fragment`, so
  someone who joins from it starts with the inviter confirmed (tested in
  `apps/server/test/malicious-server.test.ts`).
- Cannot swap ciphertexts between items/vaults/fields or replay an older version undetected:
  AEAD associated data binds vault id, item id and item version; clients keep the highest
  version seen and refuse rollbacks (shown as an "integrity warning").
- Cannot silently add itself (or anyone) to a shared vault: vault keys are only sealed to
  members of an owner-signed, hash-chained manifest (crypto-spec §4.4), verified by every
  member after each sync; public keys are self-signed, pinned on first use, and shown as safety
  numbers: the owner compares them before sharing, and a member confirms the owner's before
  saving into a vault someone else shared (an invite link carries the inviter's number, so a new
  member starts with the inviter confirmed).
- **Can**: delete data, withhold updates (freeze a client on an old state), deny service,
  serve a malicious web vault (see below), and observe metadata.

### Malicious shared-vault member, hostile import files

A member with write access can encrypt any JSON under the vault key, and an import file can
contain anything. Clients therefore normalise every item payload after decryption and at the end
of every importer (`packages/core/src/items/sanitize.ts`): known fields of the wrong type are
dropped, unknown item types are refused, attachment ids must be UUIDs (they become API paths), and
vault names must be text. Imports decompress a single data file under a 256 MB cap (also for
PGP-compressed data) and refuse archives with more than 100 000 entries. Tested in
`apps/server/test/hostile-member.test.ts` and `packages/core/test/import-hostile.test.ts`.

### Malicious web-vault JavaScript

The web vault is served by the same server it talks to, through Cloudflare. Whoever controls the
Worker, the Cloudflare account or Cloudflare's edge can change the code you run and read
everything you unlock in it: the master password, the Secret Key and the vault. This is inherent
to every web-based vault, and on phones the web vault is the only client. Cloudflare's edge does
rewrite pages when some zone features are on (for example "JavaScript detections"); the vault's
CSP blocks such scripts and `pnpm run audit:prod` reports them.

Mitigations:

- The browser extension carries the whole client and never loads code from your server. Each
  instance hands out its own (see [Extension distribution and updates](#extension-distribution-and-updates)):
  it is built, and for Firefox signed, on the operator's computer, so you trust whoever builds it
  for your family as you trust the operator, but a compromised server can't change it once
  installed.
- Strict CSP with Trusted Types and no inline script; the service worker only caches same-origin
  assets listed in a manifest of hashes produced by the build.
- Builds are reproducible: CI builds twice from clean and compares every file
  (`pnpm run repro`). Settings → About shows the commit the vault was built from and links
  `build-info.json`, which lists the files with their hashes; `pnpm run verify-served <origin>
<build dir>` compares what an instance serves with your own build of the same commit. Published hashes for tagged releases start with the first release.

Recommendation: unlock in the extension on computers; treat the web vault as a convenience, and
know that on a phone you trust your server and Cloudflare for the code.

### Extension distribution and updates

There is no browser store. `pnpm run provision-extension` builds the extension for one instance
on the operator's computer and the instance hosts the packages at `/ext/`, with an install page at
`/extension`. The property this keeps: **the server can host the extension's code but can't forge
it.**

- Firefox: each package is signed by Mozilla as an unlisted add-on, uploaded with the operator's
  addons.mozilla.org API key from the operator's computer; the key is never on the server
  ([key management](security/key-management.md)). Release Firefox installs only Mozilla-signed
  add-ons, replaces an installed one only with a package for the same add-on ID, and that ID
  belongs to the operator's Mozilla account. The update address (`/ext/firefox/updates.json`) is
  inside the signed manifest. A compromised server or Cloudflare can therefore withhold or delay
  an update (serve an old or empty updates.json, or nothing), but can't make Firefox install code
  the operator didn't sign, nor go back to an older version (Firefox only moves to a higher one).
- Chrome and Edge: the extension is loaded unpacked and updated by a person, never by the
  browser, so the server never pushes code to it. The zip is reproducible: on the same commit,
  `PAOPASS_SERVER=… PAOPASS_EXT_VERSION=… pnpm run repro` prints the SHA-256 it must have.
- What remains, at install time (and at each manual Chrome/Edge update): someone downloading from
  a compromised server gets whatever it serves. For Chrome/Edge that is any zip; for Firefox, any
  add-on Mozilla signed, and unlisted signing is automated, so an attacker can get one of their own
  signed under another ID. The install page's hashes and add-on ID come from the same server, so
  they only help when compared with ones obtained another way (the operator's own build, read out
  in person). This is trust on first use, like the web vault's, but once per install instead of
  on every visit.
- Whoever holds the signing credentials can ship code to every Firefox install of the instance.
  Mozilla can review an unlisted add-on at any time and may disable it; the Chrome/Edge copies and
  the web vault keep working.

`pnpm run audit:prod` checks that what `/ext/index.json` and updates.json list is what the instance
serves.

### Stolen session token / refresh token

Every access token is bound to a non-extractable device key (ECDSA P-256 in WebCrypto) and
every request carries a signed proof (method, path, time, token hash, body hash). A copied
token is useless without the device, and a captured state-changing request can't be replayed:
its proof is single use and valid for 30 s. Refresh tokens rotate on use; presenting an old one
revokes the session (theft detection) and e-mails the user. Sessions end after 14 days unused
and at most `SESSION_MAX_DAYS` (default 90) after login. Devices can be revoked from any other
device (with the master password), "sign out other sessions" needs nothing but the current
session, and every API request checks that its session is still live, so revocation (and account
recovery or a password change, which sign everything else out) takes effect immediately.

### Cross-site requests and hostile pages

API responses carry a deny-all CSP, `nosniff`, `X-Frame-Options: DENY`, COOP/CORP same-origin,
`no-store` and HSTS (https instances). The API refuses requests whose `Origin` is a web origin
other than the instance (or that the browser marks `Sec-Fetch-Site: cross-site`), and request
bodies must be JSON (raw bytes only for attachment uploads), so a form or `text/plain` request
from another site never reaches a handler. Extensions and Origin-less clients are allowed. The
realtime WebSocket checks the same Origin rules and takes its single-use ticket from the
subprotocol header, not the URL. Each socket is tagged with its session and device: logout,
device revocation, "sign out other sessions", a password change, a recovery, disabling or
deleting the account close the affected sockets at once (code 4001), and a ticket whose session
ended before it was used is refused.

### Misconfigured instance

A public instance without https, or with a missing or short `OPAQUE_SERVER_SETUP`/`TOKEN_KEY`,
answers every API route with 503 `misconfigured` (health says `ok: false`) instead of running
insecurely.

### Stolen unlocked device / malware on the device

Out of scope. Auto-lock (default 15 min; in the extension also on system screen lock and on
idle), clipboard wipe after 30 s and memory clearing on lock reduce exposure but cannot defeat
local malware.

### Stolen locked device (disk image)

The device stores the Secret Key, an Argon2id(64 MiB, t=3)-wrapped Account Key, and a refresh
token encrypted under that Account Key. An attacker must guess the master password at Argon2id
cost per guess before they can decrypt anything or even talk to the server. Sensitive actions
(recovery kit, second factors, revoking devices, deleting vaults or the account, admin actions,
changing the password) additionally need a fresh OPAQUE proof of the password, so an unlocked
but unattended session can't do them. Use a strong master password.

**Residual risk:** this local copy (IndexedDB / extension storage) allows an **offline**
dictionary attack on the master password at Argon2id cost, without any server rate limit,
because the Secret Key sits next to it. Disk encryption and a strong password are the defence.
After a password change, other devices keep a copy wrapped with the old password until they log
in again.

**PIN unlock** (optional, crypto-spec §5.4) adds a second wrap of the Account Key under a key that
also needs a 32-byte share held only by the server. A disk image therefore gives no offline PIN
attack; online, the server allows 5 wrong PINs per device and then erases the share (and e-mails
the owner), and it refuses any device whose session has ended or that was revoked. An attacker
with both the server database and the disk image can brute-force the PIN: for them the master
password wrap is the only barrier left.

### Phishing / look-alike domains (autofill)

The extension never autofills on page load, only on explicit user action. A login is filled
only into frames whose origin matches the saved URL by registrable domain (Public Suffix
List incl. private suffixes), never from https to http. Look-alikes such as
`example.com.evil.io` or `evil-example.com` do not match (tested). See "Browser extension"
below for frames embedded by other sites and invisible fields.

When nothing matches, the popup may suggest logins whose title or saved site has the same name
as the page (`example.com` ↔ `example.app`): that is also what a look-alike phishing domain looks
like. A suggestion is never filled. Linking it to the page ("Use here") is refused on http pages
and always asks first, naming the exact host (with its registrable domain as context) and any site already saved for that login (and the
shared vault, if it is in one); the answer is bound to the origin it showed, and the link covers
that host only. Pages on free hosting suffixes (`github.io`,
`netlify.app`, `pages.dev`…) get no suggestions at all. Tested in `packages/core/test/match.test.ts`
and `apps/web/e2e-ext/extension.spec.ts`.

### Browser extension: hostile web pages

The extension runs a content script on every page, so every page is treated as an attacker.

- **Privilege by sender, not by message.** The background classifies each message from
  browser-provided fields (`sender.id`, `sender.url`, `sender.tab`, `sender.frameId`): only
  `popup.html` (not web-accessible, so no page can frame it) gets the vault API; content
  scripts get a four-message API that never returns secrets; every message is validated by a
  per-type guard that rejects unknown types, fields and sizes (`apps/extension/lib/messages.ts`).
- **Fill policy** (`lib/policy.ts`). A frame gets a fill payload only if its own URL matches the
  item and it is the top frame or same-site (eTLD+1) with the top frame. A matching login page
  framed by another site, or any plain-http page other than localhost, needs an explicit
  confirmation in the popup or inline menu. The content script re-checks that its origin is
  the one the command names.
- **No invisible targets** (`lib/forms.ts`, `lib/geometry.ts`). Right before writing a value,
  each field must be at least 10×10 px after clipping, have an effective opacity ≥ 0.5 across
  its ancestors (including `filter: opacity()`), no hiding `visibility`/`clip`/`clip-path` and
  no blurring or darkening filter, readable text (colour and `-webkit-text-fill-color` alpha
  ≥ 0.5, not the colour of the background behind it, font ≥ 6 px, not indented out of the
  box), at least half of it left after `overflow` clipping, be inside the document and
  viewport, and win hit tests (`elementFromPoint`) at its centre and most sample points.
- **Cards and identities fill only what the user is shown.** When the menu opens on a card or
  address field, the content script picks the fields it may fill: same form, visible by the
  rules above, and within 600 px of the chosen field. The menu lists them ("Fills: name,
  e-mail, phone") for each item, the background sends only those values, and the fill writes
  no other field, even one that appears later. A form cannot collect a phone number, address
  or card number through fields the user does not see (tested in e2e).
- **No fill without a gesture.** Nothing is filled on page load; fills follow a click in the
  popup or in the inline menu, or the keyboard shortcut. The in-page icon ignores synthetic
  (`isTrusted: false`) clicks. A popup or shortcut fill goes to one frame only: the frame
  whose focused field is a login field, else the top frame, else the first allowed frame
  with a login form.
- **No password-guess oracle in the save offer.** Whether "Save login?" appears depends on the
  submitted password differing from the stored one, so a page script could write guesses and
  submit them. A submission is reported only from a trusted event during user activation
  (`navigator.userActivation`, or a click/key press in the last 5 s), and only if the
  password is still what the user typed or PaoPass filled (trusted `input` events); the
  background accepts at most 3 reports per tab and minute, checked before comparing. The
  in-page prompt opens only right after the user's gesture; otherwise the toolbar badge is the
  offer. The username the page reports is shown as data: control and bidi characters removed,
  at most 64 characters, quoted and monospaced.
- **Auto-lock is not page-controllable.** Only actions in extension UI (popup, a choice in the
  inline menu, the shortcut) restart the auto-lock timer; a menu loading or any message from a
  content script does not.
- **Inline menu isolation.** The menu is an extension page (`inline.html`) in an iframe inside
  a closed shadow root; the page cannot read it, style it, or reach it through `window.frames`.
  On Chrome its URL is dynamic per session (`use_dynamic_url`). It receives a 192-bit session
  token from the content script by `postMessage` with the extension origin as explicit target,
  and the background binds that token to the tab, the requesting frame, and the iframe's frame
  id on first use; every other exchange goes through `chrome.runtime`. The menu never asks for
  the master password ("Unlock" opens the real popup), so a spoofed menu has nothing to phish.
- **Anti-clickjacking.** While the menu is open, the content script checks on every frame that
  the host element is untouched, that neither it nor `<html>` (its only ancestor) has any
  visual effect — opacity below 1, `filter`, `transform`/`scale`/`rotate`/`translate`, `zoom`,
  `mix-blend-mode`, mask, `clip-path`, hidden visibility — and that hit tests over the iframe
  land on it; otherwise the menu closes. Inside the iframe, buttons stay disabled until the
  frame has been visible for 400 ms; on Chrome, IntersectionObserver v2 (`trackVisibility`)
  also disables them when the page occludes the frame or applies opacity/transform/filter
  effects, including to an `<iframe>` that contains the login form. Browsers without it
  (Firefox) cannot see what an embedding page does to a subframe, so there the in-page menu is
  offered only in the top frame (subframes use the popup), and a card or identity fill needs a
  second click on a separate confirmation, after another 400 ms.
- **Keys.** The Account Key lives in `storage.session` (memory only), explicitly restricted to
  `TRUSTED_CONTEXTS`. The clipboard is cleared by the background 30 s after a copy, even if the
  popup closed; with the optional `clipboardRead` permission it first checks (by hash) that the
  clipboard still holds our text. Browsers offer extensions no way to mark clipboard content as
  sensitive (excluded from clipboard history/sync), so that is not done.
- **The instance is always visible.** The popup header shows the server's hostname and its
  optional display name, as text only (control and bidi characters removed).

Not covered: a compromised renderer of the page process, other extensions with broad
permissions, and occluding overlays with `pointer-events: none` on browsers without
IntersectionObserver v2 (Firefox), which hit tests cannot see. A page that applies a filter
to `<html>` (some dark-mode extensions do) gets no in-page menu; the popup still works. A
visible field next to the one the user picked is filled if its key matches, as in browsers'
own autofill; the menu says which kinds of fields those are.

### Online password guessing and abuse

OPAQUE makes each guess an online round trip. Login attempts back off exponentially per
(e-mail, client IP or IPv6 /64), so a guesser is slowed without locking the owner out from
elsewhere; a per-IP ceiling and a much higher per-account ceiling on failed logins sit on top.
Only failures count against the account (a sprayed or abandoned login/start costs it nothing), and
an (e-mail, IP) pair that signed in during the last 30 days is exempt, so a third party can't lock
the owner out. Login, second-factor and recovery tickets are single use and bound to the account's
current credentials, so none outlives a password change or a recovery. Failed logins write at most
one activity row per account per 15 minutes; the next row reports how many were not logged, so a
flood can't push real events out of view. Second-factor codes,
re-authentication, registration and recovery, Send, alias, invite and realtime-ticket creation
are limited too, plus a general 600 requests/min per account. A public Send locks for an hour
after 10 wrong keys or passwords from anywhere, even for the right key. The first refusal per
key and window is logged. Unknown e-mails get a stable decoy response (no enumeration).

### Bot protection (Cloudflare Turnstile)

Optional (`CHALLENGE_ORIGIN` + `TURNSTILE_SECRET`, off by default; [self-host.md](self-host.md#7-bot-protection-optional)).
Threat: a script that knows only the hostname spends the instance's free daily Durable Object, D1
and OPAQUE budget through the four unauthenticated requests that need them — `login/start`,
`register/start`, `recover/start` and Send `open` (risk R13) — or locks a Send whose id it has.

- **Where it is checked.** Those four handlers validate the body (cheap, no I/O) and then require a
  Turnstile token in the `PP-Challenge` header **before** any Durable Object or D1 call (tested by
  replacing both bindings with traps, `apps/server/test/challenge.test.ts`). The token is verified
  with Siteverify (secret, token, client IP, a fresh idempotency key, 10 s timeout) and accepted
  only if `success` is true, the `action` is the one of this endpoint and the `hostname` is the
  challenge host, so a token solved for opening a Send can't be spent on a login, and one minted
  on another site using the same widget can't be replayed here. Siteverify itself makes tokens
  single use and short-lived. Unreachable or failing Siteverify → 503: it fails closed. A
  challenge origin without its secret makes the API refuse to run (503 `misconfigured`), so a
  half-configured instance is never silently unprotected.
- **Why a separate origin.** Turnstile works by running Cloudflare's script, `api.js`, in the page
  that shows the widget. In the vault's origin that script would have full DOM access to the page
  where the master password and decrypted items live, and it would need `script-src` for a third
  party and break Trusted Types. Extension pages can't load remote code at all (MV3). So the
  widget lives on its own origin (e.g. `verify.example.com`, the `paopass-challenge` Worker: no
  bindings, no storage), which the vault and the extension popup show in a sandboxed iframe
  (`allow-scripts allow-same-origin allow-popups`, no top navigation). The same-origin policy
  keeps Cloudflare's script away from the vault; the vault's CSP gains only
  `frame-src <challenge origin>` (fixed at build time from `PAOPASS_CHALLENGE_ORIGIN`), and COEP
  `require-corp` stays because the challenge page sends COEP and Turnstile's resources send
  `Cross-Origin-Resource-Policy: cross-origin` (verified in Chromium and Firefox).
- **Token hand-off.** The challenge page validates its parameters server-side (action from a fixed
  list; parent = the vault origin or an extension page; anything else gets an error page without
  script) and posts the token only to that parent (`postMessage` with an explicit target origin).
  Its CSP has no inline code (`script-src 'self' https://challenges.cloudflare.com`) and
  `frame-ancestors` lists only the vault origin and extension pages; any other path is 404 and
  any other hostname 421. The parent accepts a message only if `event.origin` is the challenge
  origin **and** `event.source` is its own iframe, and only in the expected shape. Any extension
  could frame the page for its own origin and get a token, which only proves a human-looking
  browser solved a check — the same as anyone opening the page.
- **Which page a client frames.** The web vault frames only the origin it was built for, whatever
  the server answers. The extension's manifest CSP has to allow `frame-src https:` (the origin is
  only known at runtime), so the background accepts a challenge origin only on the server's own
  registrable domain (same scheme, Public Suffix List with private suffixes), and the box says it
  never asks for a password. A malicious server could still show a page of its own domain in that
  box; it could not read the popup, and it already controls everything about that domain.
- **Not covered.** Turnstile stops automation, not people (or CAPTCHA farms); each refused request
  still costs one Worker request, so the WAF rule stays useful; signed-in devices (unlock,
  refresh, sync) are never challenged and alias mail can't be. Turnstile sends browser signals to
  Cloudflare, which already hosts the instance. Tested end to end with Cloudflare's test keys
  (always pass); the real widget's behaviour inside an extension popup (top-level
  `chrome-extension://`) is only verified with those keys.

### Phishing of the second factor

TOTP codes can be phished in real time. WebAuthn security keys can't: the assertion is bound to
the instance origin and RP ID, its challenge is single use, and a sign counter that doesn't grow
(a cloned key) is refused. With `REQUIRE_2FA`, accounts without a second factor can read but not
change data until they enrol one.

### Account takeover via e-mail / recovery

E-mail is never a recovery channel. The optional Recovery Kit is a printed 256-bit key: whoever
holds it can reset the master password (keeping the data), so it must be stored like a house
key. The server stores only a hash of a value derived from it under a separate label; it can't
use it to decrypt. Using it signs out every device, resets two-factor, sends an alert e-mail,
and replaces the key. Without the master password, the Emergency Kit and a Recovery Kit, the
data is gone — deliberately.

### Alias abuse

Unknown, disabled or suspended aliases are rejected at SMTP time; nothing is stored. Mail is
never forwarded to an address on the alias domain, and invites for such addresses are refused,
so aliases can't forward to each other in a loop.

### Tampering with the activity log

Each user's activity log is a SHA-256 hash chain and devices pin the newest row they verified:
an edited, deleted or truncated entry is detected. A server that rewrites the whole chain before
a device ever saw it is not (there is no key the server lacks). Admin actions appear in both the
admin's and the target's log.

### Data retention

Deleted vaults are purged with their files 30 days later, item tombstones after 90 days (devices
that slept past that resync), and file objects go through a deletion queue drained by the daily
cron, which also deletes orphaned objects. Deleting an account removes all of its rows and files
and leaves one tombstone event (user id only) in the instance log; it is refused while the account
owns a vault shared with others.

## Network calls

What a PaoPass client connects to. There is no analytics, telemetry or crash reporting; the web
vault's `connect-src` (in `apps/web/public/_headers`) allows only the instance itself and the
breach-check API.

| Destination                                          | When                                                                                              | What is sent                                                                                                                                                       | Can you avoid it?                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Your instance                                        | always                                                                                            | encrypted data and the metadata listed above                                                                                                                       | no                                                                                                        |
| `api.pwnedpasswords.com` (Have I Been Pwned)         | web vault only: choosing a master password (when you leave the field) and Password health → Check | the first 5 hex characters of the password's SHA-1, with padded responses (k-anonymity)                                                                            | Password health: don't run it. The master-password check runs on its own; sign-up still works if it fails |
| The bot-check origin (Cloudflare Turnstile)          | only if the operator turned bot protection on: sign-in, sign-up, recovery and opening a Send      | what Turnstile collects to tell people from bots (see [Bot protection](#bot-protection-cloudflare-turnstile))                                                      | operator's choice                                                                                         |
| Your instance, by Firefox itself (not the extension) | about once a day, for a Firefox extension provisioned by the instance                             | a GET of `/ext/firefox/updates.json` and, when there is a new version, its `.xpi`; no account data, only what any browser request carries (IP address, user agent) | install the Chrome/Edge package or a generic build instead (no automatic updates)                         |

The extension connects only to your instance and, when the operator turned bot protection on,
to the bot-check origin (which loads Cloudflare Turnstile) in its popup at sign-in. A build made for
an instance also opens that instance's `/extension` page once, in a tab, right after it is
installed. Firefox (the browser, not the extension) fetches the update manifest from the instance
as above.

## Review log

Every review below was done by AI agents run by the maintainer, each starting from a clean
context. They are not independent in the audit sense and do not replace an external audit.

- 2026-11-28 internal adversarial review (an AI agent, code-read): found and fixed a
  vault-key substitution by a malicious server (critical), owner signing unverified manifests
  (high), recovery-kit takeover from a stolen logged-in device and item-key reuse after member
  removal (medium), plus proof/body binding, batch races and a 2FA skip via public device keys
  (low). A second pass, from a clean context, verified the fixes and found remaining gaps (personal vault
  relabeled as shared, owner key rollback, trust pins reset on re-login, new vaults unpinned,
  unsafe fallbacks, and a rotation race that could clobber a concurrent edit); all fixed with
  regression tests. This is not a substitute for an external audit.
- 2026-11-29 internal pre-auth review (white-box, external attacker who knows only the
  hostname): found and fixed three account-enumeration oracles in login (the sealed login/start
  ticket was longer for real accounts; a replayed login/finish ticket and the per-account failure
  ceiling behaved differently for unknown e-mails), 500s on malformed OPAQUE messages and proofs,
  limiter calls spent on requests that could be refused for free, and a possible alias mail loop.
  Regression tests in `apps/server/test/preauth-abuse.test.ts`.
- 2026-11-29 internal white-box penetration test, four separate AI-agent reviews plus an external
  check of a production instance — see [security/pentest-2026-11-29.md](security/pentest-2026-11-29.md):
  authorization matrix of every route and actor (item history wiped through another vault,
  admins cancelling the owner's admin invites, deleted attachments still served), check-then-act
  races (a login in flight surviving a password change or recovery, quotas and caps overshot by
  parallel requests, writes by members removed mid-request), hostile vault members and import
  files (attachment-id path traversal turning "remove attachment" into a signed request against
  another API route, unvalidated decrypted payloads breaking every client, ZIP/PGP bombs), and
  deployment (Worker reachable on other hostnames, setup not asking for an alert sender or a
  security contact). All fixed with regression tests; Turnstile added for the endpoints that can
  only be protected by a bot check.

## Known limitations

- Trust on first use: a device learns each shared vault's owner, an owner's keys the first time
  it sees a vault from them (on any device, new or not, for an owner not seen before), and the
  latest manifest/key versions from the server. A malicious server could, at that moment,
  present a vault as owned by an account it controls (or by a real person, with substituted
  keys), or an older (but genuinely signed) state of a vault. Such a vault is read-only until you
  confirm its owner's safety number on that device, so nothing you save goes under a key the
  server chose; what you read there may be the server's. Existing items in a vault presented
  under another owner fail to decrypt (visible warnings). Your personal vault is not affected
  (its id is inside your encrypted account bundle), and once seen, owners, keys, confirmations
  and versions are pinned on that device across re-logins. Confirmations are per device: each
  new device of a member compares the owner's number again.

- A server that withholds a key rotation from a member can keep that member writing under the old
  vault key, and a removed member who kept that key could read those new items if the server
  hands them over. Removal protects what members save after their device has seen the rotation.
- An invite link carries the inviter's safety number. Whoever relays the link (a group chat, a
  forwarded e-mail) could swap that number for another member's; the device then confirms that
  member instead of the inviter. Send invite links over a channel you trust.
- Logins match every subdomain of the saved registrable domain by default, as in most password
  managers. A compromised or user-content subdomain that isn't on the Public Suffix List can be
  offered the login (a fill still needs your click); narrow it in the editor with **Applies to**.
- Offline guessing against a stolen device's local unlock copy (see above).
- Installing the extension from the instance trusts the instance at that moment (and at each manual
  Chrome/Edge update): see [Extension distribution and updates](#extension-distribution-and-updates).
- A member who leaves keeps whatever they already decrypted. Removing a member rotates the vault
  key automatically. When a member's account is deleted instead, the key is not rotated (there is
  no manual "replace vault key" action yet): change the passwords they could see.
- Rate limits live in Durable Objects and a per-colo Workers rate limiter; a distributed attacker
  with many /64s is slowed per network, not stopped. Optional bot protection (Turnstile) keeps
  scripts from spending Durable Object and D1 quota on the unauthenticated endpoints, not from
  spending Worker requests.
- No external audit yet.
- JavaScript cannot guarantee secret erasure from memory.
- Ed25519 signatures are not post-quantum (forgery, not decryption, would be affected).
- Metadata listed above is visible to the server.
- Free-tier Email Sending only reaches verified addresses; alerts need each member's e-mail
  verified in Email Routing.
