# Good first issues (DRAFT)

> Generated from [good-first-issues.json](good-first-issues.json) by `node scripts/go10/first-contribution-check.mts --write-md`. Do not edit by hand.
> These are drafts for maintainers; they are not published as GitHub issues. Each reproduction runs a test that fails on the current tree. The rights process is **not adopted** (legal gate OPEN): see [FIRST-CONTRIBUTION.md](FIRST-CONTRIBUTION.md).

## gfi-03: build-provenance.mts documents --out-dir but ignores it and overwrites docs/security

Labels: good first issue, area:tooling, documentation

The header of the provenance script says it takes --out-dir, but the output directory is fixed to docs/security. Running the script to try something rewrites the committed register and manifest. The header also names the wrong file extension (.ts instead of .mts).

**Reproduce**

```sh
pnpm --filter @layouthero/quality exec vitest run --root ../.. docs/contributing/acceptance/gfi-03-se01-out-dir.test.ts
```

- Expected: With --out-dir <dir> both JSON files appear in <dir> and docs/security is unchanged. Without the flag the behaviour is as today.
- Actual: <dir> stays empty and docs/security/provenance-register.json and distribution-manifest.json are rewritten.
- The failing output contains: `provenance-register.json in --out-dir`

**Required test**

```sh
pnpm --filter @layouthero/quality exec vitest run --root ../.. scripts/se01/out-dir.test.ts
```

File: `scripts/se01/out-dir.test.ts` (new)

**Constraints**

- Only read the flag and use it for outDir; leave the gate logic and the register format as they are.
- Fix the usage line in the header comment.
- The test restores any file it touches, even when it fails (see the acceptance test).
- Needs the Rust toolchain from rust-toolchain.toml and cached crates; no network access, account or paid key is needed once dependencies are installed.

**Files you will likely touch:** `scripts/se01/build-provenance.mts`, `scripts/se01/out-dir.test.ts`

**Rights:** Your change is accepted under AGPL-3.0-only. Confirm in the pull request that you have the right to submit it. This does not grant any alternative licensing permission.

## gfi-04: DTCG importer accepts bare unit strings ("px", "rem") as 0px

Labels: good first issue, area:core, bug

parseDtcgDimension strips the trailing "px" or "rem" suffix and passes the remainder straight to Number(). For a bare unit string like "px" or "rem", Number("") returns 0, so importTokensFromDtcg silently creates a 0px token (and emits a UNIT_MAPPED warning for "rem"). typography.letterSpacing has the same bug. parseDimensionValue in tokens.ts already rejects bare unit strings with a numeric regex.

**Reproduce**

```sh
pnpm --filter @layouthero/core exec vitest run --root ../.. docs/contributing/acceptance/gfi-04-dtcg-bare-unit.test.ts
```

- Expected: Bare unit strings ("px", "rem", with or without surrounding whitespace) are rejected with UNSUPPORTED_DTCG_VALUE, no token is imported, and no UNIT_MAPPED warning is emitted. Valid values like "0px", "0.5rem" and "16px" continue to import normally.
- Actual: importTokensFromDtcg imports "px" and "rem" as valid tokens with value 0 (and emits UNIT_MAPPED for "rem"), and accepts letterSpacing "px" / "rem" as 0.
- The failing output contains: `imported tokens for dimension "px"`

**Required test**

```sh
pnpm --filter @layouthero/core exec vitest run src/ds-tokens.test.ts
```

File: `packages/core/src/ds-tokens.test.ts`

**Constraints**

- Reject an empty numeric part in both parseDtcgDimension and typography.letterSpacing parsing in packages/core/src/dtcg.ts.
- Keep valid dimensions ("0px", "0.5rem", "16px", numbers) working identically.
- Do not change DTCG export output or public type definitions.
- No network access, no account and no paid key is needed.

**Files you will likely touch:** `packages/core/src/dtcg.ts`, `packages/core/src/ds-tokens.test.ts`

**Rights:** Your change is accepted under AGPL-3.0-only. Confirm in the pull request that you have the right to submit it. This does not grant any alternative licensing permission.

## gfi-05: exportHtml and exportReact drop alpha for semi-transparent solid fills (a < 1 instead of a < 255)

Labels: good first issue, area:export, bug

In packages/export/src/html.ts, solid paint colors store an 8-bit alpha channel in 0..255 (paintToCss divides by 255 when formatting rgba). However, paintToCss checks `if (a < 1)` instead of `if (a < 255)`, so any semi-transparent color with alpha 1..254 is exported as opaque rgb(r,g,b) in both HTML CSS and React inline styles.

**Reproduce**

```sh
pnpm --filter @layouthero/export exec vitest run --root ../.. docs/contributing/acceptance/gfi-05-export-solid-alpha.test.ts
```

- Expected: paintToCss emits rgba(r,g,b,a/255) for alpha values 0..254 and keeps rgb(r,g,b) for opaque alpha 255 in both exportHtml and exportReact.
- Actual: For alpha 128 or 254, exportHtml emits background-color: rgb(10,20,30); and exportReact emits backgroundColor: "rgb(10,20,30)".
- The failing output contains: `CSS background-color for alpha 128`

**Required test**

```sh
pnpm --filter @layouthero/export exec vitest run src/export.test.ts
```

File: `packages/export/src/export.test.ts`

**Constraints**

- Only fix the alpha threshold in paintToCss (a < 255) so opaque colors (a = 255) still emit rgb().
- Do not change the CSS/TSX formatting of layout, geometry or token variables.
- Add test cases covering opaque (255), semi-transparent (128, 254) and transparent (0) solid fills in packages/export/src/export.test.ts.
- No network access, no account and no paid key is needed.

**Files you will likely touch:** `packages/export/src/html.ts`, `packages/export/src/export.test.ts`

**Rights:** Your change is accepted under AGPL-3.0-only. Confirm in the pull request that you have the right to submit it. This does not grant any alternative licensing permission.
