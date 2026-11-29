# Security policy

PaoPass is a password manager; security reports are the most valuable contribution you can make.
Thank you for taking the time.

PaoPass is pre-1.0, has **not had an external security audit** and is **not certified** against any
standard. How it is built and what is known to be missing is documented in
[docs/security/](docs/security/README.md).

## Supported versions

| Version                                            | Supported                |
| -------------------------------------------------- | ------------------------ |
| `main` (and the latest release, once there is one) | Yes                      |
| Older releases and commits                         | No: update to the latest |

Until 1.0 there are no long-term branches; fixes land on `main` and in the next release.
Instances that run older code are out of scope for reports that are already fixed on `main`.

## Reporting a vulnerability

**Do not open a public issue, discussion or pull request for a vulnerability.**

Report privately through GitHub Security Advisories:
<https://github.com/phrbarbosa/paopass/security/advisories/new> (repository → Security → Report a
vulnerability). There is no security e-mail address. If you can't use private advisories, open a
public issue that says only "please contact me about a security issue", without details, and we
will arrange a private channel.

Please include:

- Affected component: `packages/core` (crypto, client SDK, importers), `apps/server` (API, alias
  e-mail handler, cron), `apps/web` (web vault), `apps/extension` (browser extension),
  `apps/challenge` (bot-check page), build or release pipeline, or documentation (e.g. an unsafe
  procedure).
- Version or commit, browser and OS where relevant.
- Steps to reproduce, ideally a minimal proof of concept against a local instance
  (`pnpm --filter @paopass/server run dev`) or your own deployment.
- Impact: what an attacker gains, and which attacker you assume (network, another member of the
  instance, a malicious server/operator, a hostile web page, a malicious dependency, ...). The
  attacker model is in [docs/threat-model.md](docs/threat-model.md).
- Whether you want to be credited, and under which name.

## What happens next

| Step                        | Target                                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Acknowledgement             | within **3 business days**                                                                                              |
| Triage (validity, severity) | within **7 days** of the report                                                                                         |
| Fix                         | by severity: critical 7 days, high 30 days, medium 90 days (see [vuln-management.md](docs/security/vuln-management.md)) |
| Coordinated disclosure      | advisory published when the fix is released, at the latest **90 days** after the report unless we agree otherwise       |

We keep you informed at each step, agree the disclosure date with you, and credit you in the
advisory. If a target is going to slip, we tell you why. These are the commitments of a small
volunteer project, not contractual guarantees.

## Safe harbor

We will not pursue or support legal action against good-faith research that follows this policy.
Good faith means:

- Test **only against an instance you own** (your own Cloudflare account or a local dev server),
  never against someone else's PaoPass instance, without the operator's written permission.
- Use only accounts and data you created. Do not access, modify or keep other people's data; if
  you reach any by accident, stop, don't keep it, and tell us.
- No social engineering, phishing or physical attacks against users, operators or maintainers.
- No denial-of-service, load testing or automated scanning that degrades a service, and no
  attacks on Cloudflare's or GitHub's infrastructure.
- Give us reasonable time to fix before any public disclosure, as described above.

If in doubt about whether something is allowed, ask in the advisory before doing it.

## Scope

**In scope**

- Cryptography and its implementation (`packages/core/src/crypto`, [docs/crypto-spec.md](docs/crypto-spec.md)):
  anything that lets the server, Cloudflare, a network attacker or another member learn or silently
  modify vault contents, keys, the master password or the Secret Key.
- Authentication (OPAQUE, Secret Key, TOTP, WebAuthn, Recovery Kit), session binding and request
  proofs, step-up re-authentication, rate limiting.
- Authorization between users, vaults, roles and admin functions; invites and bootstrap.
- The malicious-server properties claimed in the threat model (key substitution, rollback,
  manifest forgery).
- The web vault: XSS, CSP/Trusted Types bypasses, clickjacking, service-worker issues.
- The browser extension: autofill into the wrong origin or into invisible fields, message-passing
  privilege escalation, inline-menu spoofing or clickjacking, leaking secrets to web pages.
- Importers (parsing untrusted files), the e-mail alias handler, Send links, attachments.
- The optional bot protection: getting past the Turnstile check without a valid token, a token
  for one action or host accepted for another, the challenge page posting a token to anyone but
  the vault or the extension that framed it, or Turnstile's script reaching the vault's origin.
- The build, CI and release pipeline (supply chain, provenance, reproducibility).
- Documentation that tells operators or users to do something unsafe.

**Out of scope**

- The Cloudflare platform itself (Workers, D1, R2, Email Routing, TLS termination): report to
  Cloudflare.
- Misconfiguration of a specific self-hosted instance (weak zone settings, a leaked operator API
  token, a `BOOTSTRAP_TOKEN` left in place), unless PaoPass's code or documentation causes it.
- Missing hardening headers or other findings on instances not running current code, and reports
  about headers without a demonstrated exploit.
- Attacks that need a compromised device, OS or browser, or another malicious extension with full
  page access, and offline guessing against a stolen device copy: documented residual risks in the
  threat model. Ways to make them materially harder are welcome as hardening suggestions.
- A malicious server serving a malicious web-vault bundle: inherent and documented (use the
  extension). Concrete verification mechanisms are welcome as suggestions.
- Denial of service through Cloudflare free-tier limits of your own account.
- Metadata the documentation already lists as visible to the server.
- Vulnerabilities in dependencies without a demonstrated impact on PaoPass (report them upstream;
  our scanners usually catch them).

## Credit

There is no bug bounty: we can offer credit and thanks, not money. With your permission we credit
you in the GitHub Security Advisory and in the release notes of the fix. Fixes are announced as a
GitHub Security Advisory and a release; operators are asked to watch the repository's releases
and security alerts ([self-host.md](docs/self-host.md#updating)). A list of acknowledged researchers will be kept here.

### Hall of fame

_No external reports yet._

## More

- [docs/security/README.md](docs/security/README.md): security documentation index (SoA, ASVS,
  NIST 800-63B, OWASP Top 10, risk register, incident response, key management, SDLC)
- [docs/threat-model.md](docs/threat-model.md) and [docs/crypto-spec.md](docs/crypto-spec.md)
- Every instance serves `/.well-known/security.txt` (RFC 9116), pointing here unless the operator
  set their own `SECURITY_CONTACT`.
