# Content guidelines

Words are most of this interface. A family password manager succeeds when Lúcia (71) and Bia (14) understand every screen without
asking Carla — see [personas.md](personas.md). These rules describe how the existing copy is written, so new copy sounds the same.

## Voice and tone

**Voice (always):** calm, direct, on the person's side. We explain what happens and why in the fewest words that are still true.
We never blame, never dramatise, never use security as a scare tactic.

**Tone (by moment):**

| Moment              | Tone                              | Example (en / pt-BR, from the locale files)                                                                          |
| ------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Onboarding          | Reassuring, concrete              | "One more key, made for you" / "Mais uma chave, feita para você"                                                     |
| Routine success     | Short, factual                    | "Password copied. The clipboard clears in 30 s."                                                                     |
| Recoverable error   | Matter-of-fact + next step        | "Too many attempts. Wait a few minutes and try again." / "Muitas tentativas. Espere alguns minutos e tente de novo." |
| Irreversible action | Serious, specific, no exclamation | "Delete “Netflix” forever?" — "This can't be undone. Attachments are deleted too."                                   |
| Possible attack     | Clear, not alarmist, actionable   | "Sign out any device you don't recognize, then change your master password."                                         |

## Microcopy rules

1. **Sentence case** for everything: titles, buttons, menu items, labels ("Move to another vault", not "Move To Another Vault").
   Product terms keep their capitals where they are names: _Secret Key_, _Emergency Kit_, _Recovery Kit_, _Trash_ (as a place).
2. **Buttons say the verb and, if ambiguous, the object.** "Delete forever", "Sign out device", "Create and copy", "Import 152
   items" — never "OK" or "Yes". In confirmations, the confirm button repeats the action of the title; the cancel button may say what
   staying means ("Keep editing").
3. **Explain consequences before the action, not after.** Destructive and security dialogs state what will happen to data, other
   devices and other people: "Every device except this one must sign in again. Use it if you lost a device or suspect someone else is
   signed in."
4. **No jargon; if a term is unavoidable, define it where it appears.** Say _one-time code_ (not TOTP), _safety number_ (not key
   fingerprint), _encrypted on this device before upload_ (not E2EE). Technical words appear only where the reader needs them to act
   (e.g. "otpauth://" in the hint for pasting a 2FA setup key).
5. **Error messages say what to do next.** Every error from the server, the crypto layer or the browser goes through
   `friendlyError()` ([lib/errors.ts](../../apps/web/src/lib/errors.ts)): what went wrong in the person's terms + the next step.
   "That Secret Key has a typo. Check each group against your Emergency Kit." Never show a stack trace or an HTTP code.
6. **Name the object.** Toasts and dialogs include the item, vault, person or device: "“Netflix” moved to Trash", "Remove
   ana@example.com?", "Sign out “Chrome on Android (web)”?". Icon-button labels do the same for screen readers ("Copy password of
   Netflix").
7. **One idea per sentence; one sentence per hint.** Section descriptions and field hints are a single sentence. Longer
   explanations (the Secret Key, recovery) are one short paragraph, shown once, at the moment of need.
8. **Format hints show the real shape:** "It starts with PP1- and has 6 groups", "Starts with PPR1-", placeholder `PPS1-…`, "6
   digits from your authenticator app".
9. **Numbers are localised and pluralised** with `tn()` (`Intl.PluralRules`) and `toLocaleString`; dates with `fmtDate` /
   `fmtRelative` (`Intl.DateTimeFormat` / `RelativeTimeFormat`). Never concatenate "s".
10. **No secrets in copy that persists.** Toasts may name an item, never a value. Nothing sensitive goes into URLs, page titles or
    `localStorage` (see [README.md](README.md#8-private-by-construction-even-in-the-ui)).

## Localisation (pt-BR / en)

- **English source strings are the keys.** Code calls `t("Move to Trash")`; [locales/pt.ts](../../apps/web/src/lib/locales/pt.ts) maps
  that exact string to Portuguese; English needs no table. Long texts use short ids (`t("kit.explain")`) whose English lives in
  [locales/en.ts](../../apps/web/src/lib/locales/en.ts). Interpolation uses `{name}` placeholders, which both languages keep.
- **Changing English copy changes the key**, so the Portuguese entry must be updated in the same commit (the gate below will
  fail otherwise).
- **The gate:** [scripts/i18n-check.mjs](../../scripts/i18n-check.mjs) scans `apps/web/src` for `t("…")`, `tn(n, "…", "…")` and the
  Activity labels table, and fails CI (`pnpm run ci`, step "i18n") when a string has no Portuguese translation or an id-style key has
  no English text; unused Portuguese entries are only warned about. Run it with `node scripts/i18n-check.mjs` (`--list` prints the
  missing keys as JSON).
- **Language switch** is live: `setLang()` re-renders in place, updates the UI kit's built-in strings (`setUiText`) and `<html lang>`.
  The initial language comes from the saved preference, else `navigator.language` (pt\* → Portuguese).
- **pt-BR style:** _você_, informal but not slangy; "Não dá para desfazer" rather than "Não é possível desfazer"; sentence case as in
  English; keep product names (Proton Pass, Bitwarden, YubiKey) and the international terms _Secret Key_, _passkey_, _alias_.
- **The extension** has its own key-based dictionary ([apps/extension/lib/i18n.ts](../../apps/extension/lib/i18n.ts), checked by
  `test/i18n.test.ts`) and must use the same glossary.

Known localisation issues to fix: "{label} copied." is translated "{label} copiado", which is wrong for feminine labels ("Senha
copiado", `pt.ts:760`); import warnings and the default "Personal" vault name come from `packages/core` untranslated; the Activity
gate's regex only matches quoted keys, so the unquoted `reauth:` label is not checked (`scripts/i18n-check.mjs:22`).

## Glossary

Use these terms exactly, in both languages. Portuguese values are those in `apps/web/src/lib/locales/pt.ts`.

| English                             | pt-BR                                           | What it is (say it this way when explaining)                                                                                                   | Notes                                                                                                                              |
| ----------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| master password                     | senha mestra                                    | "The only password you'll need to remember."                                                                                                   | Lower case mid-sentence. Never "password" alone when the master password is meant.                                                 |
| Secret Key                          | Secret Key                                      | A second key created on your device and mixed into the encryption; needed with the master password on a new device. Starts `PP1-`.             | Kept in English in pt-BR on purpose: it matches the printed kit and avoids confusion with _chave de segurança_ / _de recuperação_. |
| Emergency Kit                       | Kit de Emergência                               | The page you print or save with the server address, e-mail and Secret Key.                                                                     | Capitalised: it's a named document.                                                                                                |
| Recovery Kit                        | Kit de Recuperação                              | Optional printed key that resets a forgotten master password without losing data.                                                              | The key itself is the **recovery key** / _chave de recuperação_ (`PPR1-`). Don't confuse with 2FA **recovery codes**.              |
| recovery codes (two-factor)         | códigos de recuperação                          | Single-use codes that replace the authenticator app if you lose your phone.                                                                    | Always plural; always tied to two-factor.                                                                                          |
| safety number                       | número de segurança                             | A number you compare with someone in person or on a call to be sure a share goes to the right person.                                          | 8 groups of 5 digits. Never "fingerprint".                                                                                         |
| vault                               | cofre                                           | A group of items with its own members. Everyone has a personal vault that can't be shared.                                                     | The personal vault is currently named "Personal" by `packages/core` in both languages.                                             |
| item                                | item / itens                                    | One saved thing: login, secure note, card, identity, Wi-Fi, SSH key, other.                                                                    | Types: Login / Login, Secure note / Nota segura, Card / Cartão, Identity / Identidade.                                             |
| alias (e-mail alias)                | alias (alias de e-mail)                         | An address that forwards to your inbox and can be paused or deleted.                                                                           | Screen title: E-mail aliases / Aliases de e-mail. "Hide my e-mail" is not used.                                                    |
| Secure send, secure link            | Envio seguro, link seguro                       | A link that shows a piece of text a limited number of times and expires.                                                                       | The screen is _Secure send_; the result is a _link_. Avoid "Send(s)" as a noun (still used in `account.deleteWarn`).               |
| setup code                          | código de configuração                          | A code (QR or `PPS1-…`) shown on a signed-in device that fills in your e-mail and Secret Key on a new one. Never contains the master password. | The sign-in link reads "Usar um código de outro dispositivo", without _de configuração_: align it.                                 |
| setup token                         | token de instalação                             | One-time token printed by the server setup script for the first account.                                                                       | Owner only.                                                                                                                        |
| invite code / invite link           | código de convite / link de convite             | Single-use, expires in 7 days.                                                                                                                 |                                                                                                                                    |
| security key / passkey              | chave de segurança / passkey                    | A YubiKey-style device or a passkey on your phone/computer that replaces the 6-digit code at sign-in and can't be phished.                     | Section: "Security keys and passkeys" / "Chaves de segurança e passkeys". Passkeys saved in items are a separate concept.          |
| two-factor sign-in, two-factor code | entrada em dois fatores, código de dois fatores | A code from an authenticator app asked when a new device signs in.                                                                             | Not "2FA" in running text (allowed in the item-field hint).                                                                        |
| one-time code                       | código de uso único                             | The 6-digit code an item generates for a website's own two-factor.                                                                             | Never "TOTP" in the UI.                                                                                                            |
| lock / unlock                       | bloquear / desbloquear                          | Lock keeps the vault encrypted on this device; unlocking needs only the master password.                                                       | Distinct from sign out.                                                                                                            |
| sign in / sign out                  | entrar / sair                                   | Sign out removes the account from this device; signing in again needs master password + Secret Key.                                            | For other devices pt-BR uses _desconectar_; prefer one verb.                                                                       |
| Trash                               | Lixeira                                         | Deleted items stay 30 days, then are removed for good.                                                                                         | "Move to Trash" vs. "Delete forever".                                                                                              |
| Owner / Administrator / Member      | Dono / Administrador / Membro                   | Instance roles.                                                                                                                                |                                                                                                                                    |
| Can edit / Can view                 | Pode editar / Pode ver                          | Vault access levels.                                                                                                                           | Never "write/read".                                                                                                                |
| passphrase                          | frase-senha                                     | A password made of random words.                                                                                                               |                                                                                                                                    |
| Password health                     | Saúde das senhas                                | Weak, reused and breached passwords, checked locally (breaches by k-anonymity).                                                                |                                                                                                                                    |
