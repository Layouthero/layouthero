# Your first contribution (DRAFT)

> **DRAFT — the rights process below is not adopted.** The choice between a CLA and a DCO-style sign-off (see [CLA-DRAFT.md](../legal/CLA-DRAFT.md)) is a maintainer and legal decision that is still open. Until then, [CONTRIBUTING.md](../../CONTRIBUTING.md) applies: original changes under AGPL-3.0-only, you keep your copyright. Nothing here grants alternative-licensing permission.

You need no account with a paid service, no AI provider key and no network access once dependencies are installed.

## 1. Get a local copy that works

```sh
git clone https://github.com/layouthero/layouthero.git
cd layouthero
pnpm install --frozen-lockfile        # Node.js 22, pnpm 9.15.0
```

Details and the native engine: [README.md](../../README.md#development). The Rust toolchain (`rust-toolchain.toml`) is only needed for issues that say so.

## 2. Pick an issue

The current drafts are in [GOOD-FIRST-ISSUES.md](GOOD-FIRST-ISSUES.md). Each one has a **reproduction command**: it runs a test that fails today and shows the problem. Each says which files you are expected to touch (at most three) and which **required test** to extend. Legal, release, CI, lockfile and policy files are never part of a first issue.

## 3. Reproduce, fix, test

1. Run the reproduction command from the issue. It must fail with the message the issue quotes. If it does not, the issue may already be fixed: say so.
2. Make the smallest change that fixes it.
3. Add your cases to the required test file and run its command. Run the reproduction command again: it now passes.
4. Run `pnpm run typecheck` and the tests of the package you touched.

Use invented data only. Never paste real paths, client names, keys or private projects.

## 4. Open a pull request

Follow the [pull request template](../../.github/PULL_REQUEST_TEMPLATE.md): list the commands you ran with the actual results and tick the rights box. Link the issue.

## 5. Rights, as they stand today

- Your change is taken as **AGPL-3.0-only**. The rights box in the template is your statement that you may submit it.
- No CLA is signed and no signature data is collected. A first contribution is therefore **not** part of any alternative offer. `firstContributionRights()` in `packages/permissions` classifies it that way and a test pins it.
- A separate permission for other licensing would need a decision by the maintainer, a lawyer-reviewed text and private records. Not implemented, not promised.

## 6. Check the set yourself

```sh
node scripts/go10/first-contribution-check.mts            # validates the drafts and confirms each reproduction still fails
node scripts/go10/first-contribution-check.mts --clean-room   # the same in a fresh clone, with keys removed from the environment
```
