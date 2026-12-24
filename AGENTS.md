# Instructions for coding agents

- LayoutHero is pre-alpha. Do not claim that a feature or a release exists unless you verified it in the current tree.
- Change a document only through a validated command in `packages/core`. Keep stable ids, old files readable and undo working.
- New fields of the file format are optional and listed in `required_features`. Add a test with an old file.
- Add regression tests for changed behaviour, above all for saving, undo, permissions and MCP input. Do not weaken a test or a limit to make it pass.
- Keep keyboard use, visible focus and names for screen readers. Every text of the interface exists in Polish and English (`apps/web/src/i18n`).
- Never commit keys, real designs or private logs. Give a model no access to files, a shell or the network by default.
- Do not invent measurements. Do not change the license, the public interfaces or the file format without asking.

Checks, from the root of the repository, with Node.js 22 and pnpm 9.15.0:

```sh
pnpm install --frozen-lockfile && pnpm run typecheck && pnpm test && pnpm run build
cargo clippy --locked --workspace --all-targets && cargo test --locked --workspace --all-targets
```

`pnpm run test:artifacts` builds the engine that many web tests need. Normal test runs must not change committed files; see `docs/testing-evidence.md`.

Say at the end what you changed, which checks you ran with which result, and what is left. Do not merge or publish.
