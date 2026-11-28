# Personas

Four people, drawn from who actually uses a family or small-team instance. They are composites, not real users. Each section
ends with the design decisions that exist mainly because of that persona.

## 1. Carla — the instance owner (technical)

> "I set it up so my family stops reusing the same password. If they call me every week, I failed."

|                        |                                                                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Role**               | Owner of the instance (`owner`), deployed it on Cloudflare, maybe under her own brand. Admin for 3–10 people.                                                                          |
| **Context**            | Laptop with Chrome or Firefox plus the extension; Android phone. Comfortable with a terminal, not a designer.                                                                          |
| **Goals**              | Get everyone off Proton Pass / notebooks in one weekend; know the server can't read anything; be able to help without seeing anyone's passwords; rebrand it without breaking security. |
| **Frustrations**       | Support calls about "the key thing"; people losing the Secret Key; not knowing who is still on an old device; tools that make her the single point of recovery.                        |
| **Devices**            | Desktop (primary), phone, sometimes a family tablet.                                                                                                                                   |
| **Success looks like** | Invites sent from Settings → Family & invites, everyone signed up with a Recovery Kit, a shared "Family" vault with verified safety numbers, 2FA required, and no calls for a month.   |

**Designed for Carla:** invite links with a QR code and a single-use code in the URL fragment
([Family.svelte](../../apps/web/src/screens/settings/Family.svelte)); "This is the first account on this server" bootstrap
checkbox on sign-up; disable / enable / delete accounts and change roles behind step-up confirmation; the admin-required-2FA
banner that blocks changes until the member complies ([Shell.svelte](../../apps/web/src/layout/Shell.svelte)); an Activity log
with an integrity check; a build-time brand pipeline that refuses unsafe SVGs ([branding/README.md](../../branding/README.md)).

## 2. Paulo — the non-technical family member migrating

> "I had everything in Proton. Or in the little notebook in the drawer. I just want it to fill in like before."

|                        |                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Role**               | `member`, invited by Carla. 40s, uses a computer daily for work, never configured a password manager himself.                                          |
| **Context**            | Work laptop (Chrome, Windows), personal iPhone. Has ~150 logins in Proton Pass, a few cards, a Wi-Fi password he always forgets.                       |
| **Goals**              | Move everything over without retyping; autofill on the sites he uses; copy a password quickly when autofill can't help.                                |
| **Frustrations**       | Long setup flows; being asked for something he doesn't have ("Secret Key?"); exports that fail silently; losing items in a migration and not noticing. |
| **Devices**            | Laptop for setup and import; phone for daily look-ups.                                                                                                 |
| **Success looks like** | Sign-up in 3 short steps, Emergency Kit printed, Proton export imported with counts that match, extension filling logins on day one.                   |

**Designed for Paulo:** the 3-step sign-up with a step indicator; the Emergency Kit screen that must be acknowledged before
continuing and then lands on **Import** when the vault is empty ([Kit.svelte](../../apps/web/src/screens/auth/Kit.svelte));
source-specific export instructions, automatic format detection and a preview with counts per type
([Import.svelte](../../apps/web/src/screens/Import.svelte)); the in-page menu next to login fields in the extension.

## 3. Lúcia (71) and Bia (14) — low tolerance for jargon

> Lúcia: "If it says 'cryptographic', I close it." Bia: "Why do I need two passwords? Just let me in."

|                        |                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Role**               | `member`. Lúcia is Carla's mother; Bia is her niece. Different ages, same constraint: they will not read long text and will not learn concepts.                                                          |
| **Context**            | Lúcia: tablet or phone, large text, sometimes reading glasses, slow and careful. Bia: phone only, fast, impatient, shares devices with siblings.                                                         |
| **Goals**              | See the bank / streaming / school password and copy it. Never get locked out.                                                                                                                            |
| **Frustrations**       | Tiny buttons, words like "vault key", "TOTP", "fingerprint"; being logged out "for no reason"; scary red messages with no instruction.                                                                   |
| **Devices**            | Phone/tablet; Lúcia may use the family computer with Carla next to her for setup.                                                                                                                        |
| **Success looks like** | Unlocks with one password, finds an item by typing three letters, taps copy. When something goes wrong, the message says what to do ("Wrong master password. Check Caps Lock and the keyboard layout."). |

**Designed for Lúcia and Bia:** plain-language labels (_one-time code_, not TOTP; _safety number_, not fingerprint); the unlock
screen says why it locked ("Locked after a period of inactivity.") ([Unlock.svelte](../../apps/web/src/screens/auth/Unlock.svelte));
16 px base text and inputs, 40 px controls, a bottom navigation bar on phones; master password rules are "at least 12
characters" plus a breach check, no composition rules, and a **Generate** button that suggests a five-word passphrase
([MasterPasswordField.svelte](../../apps/web/src/components/MasterPasswordField.svelte)); an always-available language and
light/dark switch before sign-in ([QuickPrefs.svelte](../../apps/web/src/components/QuickPrefs.svelte)).

**Not yet designed for them:** quick-copy buttons on list rows are hidden on touch screens, so a phone user always opens the
item first; see [heuristics.md](heuristics.md#7-flexibility-and-efficiency-of-use).

## 4. Diego — the security-conscious reviewer (optional)

> "Show me what the server sees, and show me the UI can't be tricked into filling the wrong site."

|                        |                                                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Role**               | A technically skilled member, an auditor Carla asked for a second opinion, or a store reviewer for the extension.                                                                |
| **Context**            | Desktop, devtools open. Reads `SECURITY.md`, the threat model and `PERMISSIONS.md` before trusting anything.                                                                     |
| **Goals**              | Verify that the build he runs is the published one; that the UI never leaks secrets (URLs, clipboard, logs); that confirmations can't be bypassed; that permissions are minimal. |
| **Frustrations**       | Security theatre (badges with no mechanism), hidden network calls, autofill on page load, vague permission justifications.                                                       |
| **Devices**            | Desktop browsers, often several.                                                                                                                                                 |
| **Success looks like** | Finds the mechanism behind each claim: build hash in Settings → About, strict CSP with Trusted Types, safety numbers before sharing, frame-origin checks before filling.         |

**Designed for Diego:** Settings → About shows version, commit and a link to `build-info.json` to compare with the release
([About.svelte](../../apps/web/src/screens/settings/About.svelte)); the e2e run fails on any CSP / Trusted Types violation
([e2e/axe.ts](../../apps/web/e2e/axe.ts) `watchCsp`); the Activity log shows "Log integrity verified (n events)" or a broken-chain
warning ([Activity.svelte](../../apps/web/src/screens/settings/Activity.svelte)); the extension's in-page menu keeps its buttons
disabled until the frame has been visibly unobstructed for 400 ms and asks before filling cross-site or insecure frames
([Inline.svelte](../../apps/extension/entrypoints/inline/Inline.svelte)).

## What the personas imply together

| Need                         | Carla | Paulo | Lúcia / Bia | Diego | Consequence in the UI                                                          |
| ---------------------------- | :---: | :---: | :---------: | :---: | ------------------------------------------------------------------------------ |
| Few concepts, explained once |   ●   |   ●   |      ●      |       | Glossary of ~10 terms, each with a one-line explanation where it first appears |
| Self-service recovery        |   ●   |   ●   |      ●      |       | Recovery Kit on by default at sign-up; setup codes for new devices             |
| Verifiable mechanisms        |   ●   |       |             |   ●   | Safety numbers, build info, log integrity, CSP gate                            |
| Phone-first daily use        |       |   ●   |      ●      |       | Bottom nav, list → detail, 16 px inputs, offline read                          |
| Speed for experts            |   ●   |       |             |   ●   | Keyboard shortcuts, quick copy, Enter-to-fill in the popup                     |
