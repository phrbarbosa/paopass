# Contributing to PaoPass

Thank you. Reviews of the cryptography and of the browser extension are the most valuable
contributions; bug reports, fixes, translations and documentation come right after.

**Security issues go through [SECURITY.md](SECURITY.md)**, never through a public issue or pull
request.

## Set up

Node 22+, pnpm (the version in `package.json` → `packageManager`), and Docker: the pre-commit
secret scan (gitleaks) runs in Docker and refuses the commit without it, and the full pipeline's
scanners need it too.

```sh
pnpm install                                                    # also installs the git hooks (lefthook)
pnpm --silent --filter @paopass/server run gen-secrets > apps/server/.dev.vars
pnpm --filter @paopass/server run db:local
pnpm --filter @paopass/web build && pnpm --filter @paopass/server run dev   # http://localhost:8787
pnpm --filter @paopass/web exec playwright install --with-deps chromium     # once, for end-to-end tests (add firefox for Turnstile)
```

Run one package's tests with `pnpm --filter @paopass/core test` (or `@paopass/server`,
`@paopass/web`, `@paopass/extension`, `@paopass/ui`, `@paopass/challenge`).

## Before you open a pull request

- `pnpm run ci` is the quick gate: config, format, lint, i18n, types, tests, secrets, dependency
  and static analysis. Its scanners run in Docker; without Docker those steps are skipped, and a
  skipped step fails the run unless you pass `--allow-skip`, so a green summary never hides a step
  that didn't run.
- `pnpm run ci:full` adds builds, reproducibility, SBOM, licenses, end-to-end tests with
  accessibility audits, the real Turnstile widget, ZAP and mutation testing. The Turnstile test
  reaches `challenges.cloudflare.com` and also runs in Firefox, so it needs `PW_TURNSTILE=1` and
  `playwright install firefox`; CI sets both. Run a subset with
  `node scripts/ci/run.mjs full --only e2e,zap` or skip one with `--skip mutation`.
- The git hooks run gitleaks, the config guard, ESLint and Prettier before each commit, and the
  quick pipeline before each push. Skip them once with `LEFTHOOK=0` only if you know why.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat(extension): …`, `fix(server): …`); the `commit-msg` hook checks it.

## Rules the code keeps

- **No change may break data that is already stored.** Production instances hold real vaults:
  formats and protocol changes must be additive, and D1 migrations only add.
- Every security fix comes with a regression test that fails without the fix.
- Every user-visible string is translated: English source, Portuguese in
  `apps/web/src/lib/locales/pt.ts` and `apps/extension/lib/i18n.ts` (`pnpm run ci` checks it).
- Docs state only what the code does; `scripts/check-docs.mjs` checks links, paths and commands.
- No real personal data in fixtures, screenshots or examples.
- No new third-party network calls from the clients without updating
  [the network calls table](docs/threat-model.md#network-calls).

## License

By contributing you agree that your contribution is licensed under
[AGPL-3.0-or-later](LICENSE).
