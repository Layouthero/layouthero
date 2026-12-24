# CI permissions matrix — SE12 (release secrets)

Engineering policy implemented in `.github/workflows/ci.yml` and
`.github/workflows/release.yml`, enforced by
`packages/platform/src/releaseGate.ts` (`evaluateReleaseSecretsGate`) and
`packages/secrets/src/releaseScan.ts` (artifact secret scan).

## Matrix

| Stage | Trigger | Secrets available | Permissions | Gates |
|---|---|---|---|---|
| Fork PR tests | `pull_request` from a fork | **None** (GitHub does not pass secrets to fork PRs; workflow also declares `permissions: contents: read`) | `contents: read` | typecheck, tests, build, artifact secret scan, provenance register |
| Main CI | `push` to `main` | None used by the workflow | `contents: read` | same as fork PR + rustfmt/clippy/cargo test/wasm/cargo audit |
| Publication | `workflow_dispatch` of `release.yml`, protected environment `release` | Only environment-scoped secrets (signing key), never exposed to PRs | `contents: read` (release upload permissions are a separate maintainer decision) | tests + build + secret scan + provenance + **release secrets gate** (signature, environment, scans, source offer, supply chain) |

Rules:

1. Tests never require real credentials — fake credentials and fixtures only
   (AGENTS.md). A fork PR passes the full suite with zero secrets.
2. The release stage runs only in the protected `release` environment.
   `evaluateReleaseSecretsGate` blocks when the environment is not `release`
   or the package signature is missing/invalid.
3. Without maintainer-provided `release-evidence.json`
   (`docs/production-plan/evidence/SE12/`), `scripts/se12/release-gate.mjs`
   fails → publication is blocked. This is the default state today.
4. Release artifacts are scanned for secrets after build
   (`scripts/se12/scan-release.mjs`); any finding fails the stage.

## Test-key rotation and revocation runbook

Signing keys (Ed25519, `packages/platform/src/release.ts`):

1. Generate a new key pair outside the repository (never commit private keys).
2. Update the trusted `keyId` + public key in the release environment.
3. Re-sign the release package with the new key.
4. Verify: packages signed with the previous key fail `verifyPackage` with
   `KEY_MISMATCH` under the new trusted identity (tested in
   `releaseGate.test.ts` with ephemeral keys).
5. Record the rotation date and retire the old public key from trust.

Provider/test secrets (`packages/secrets` encrypted store):

1. `SecretStore.update(id, { value })` re-encrypts with a fresh salt/IV and
   sets `rotatedAt` — the previous value no longer decrypts (tested).
2. `RevocationManager.revoke(id, "rotation", actor)` marks the secret revoked;
   `get` returns `SECRET_REVOKED` and `exists` is false (tested).
3. Revocation log records who/when/why; bulk revocation by scope is available
   (`revokeByScope`).

## Open gates (maintainer decisions)

- [ ] Create the protected `release` GitHub environment with required
  reviewers and environment-scoped signing secrets (OPEN — GitHub settings).
- [ ] Generate and store the production signing key; record its keyId (OPEN).
- [ ] Decide release-upload permissions/channel (OPEN — publication decision).
- [ ] Provide signed `release-evidence.json` for an actual release (OPEN).

No production keys exist in the repository; tests use ephemeral keys only.
