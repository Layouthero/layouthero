# LayoutHero — Secret Handling Audit (M5-03)

## Principle
Provider credentials are never stored in exported project files, never logged, and never exposed to plugins (SECURITY.md:17). Secrets use encrypted local storage with explicit revocation and expiry.

## Components audited

### packages/secrets — encrypted secret store (M3-02)
| File | Purpose | Security property |
|------|---------|-------------------|
| src/store.ts | AES-GCM-256 encrypted store (Web Crypto) | At-rest encryption, random salt/IV per secret, expiry, revocation, no plaintext |
| src/endpoint.ts | Endpoint security checker | TLS required, allowed-host allowlist, blocklist, credential leak regex |
| src/revocation.ts | Revocation manager | Bulk revoke, auto-revoke expired (90 days), revocation log, allowed reasons |
| src/types.ts | Secret types | Scopes: project/endpoint, result excludes value unless decrypted |
| src/secrets.test.ts | Unit tests | Encrypt/decrypt round-trip, revoke, expiry, endpoint validation |

### packages/provider — HTTP adapter (M3-03)
- `headersFor()`: adds `Authorization: Bearer <token>` only from config; token never logged
- `fetchWithRetry()`: timeout (30s default), AbortController, max 2 retries
- No secret logging on errors (status/statusText only)

### packages/permissions — permission manager (M3-06)
- Role-based scopes, grants, revoke, audit log
- One-use approval with `expected_revision` + `operations_digest` + actor match
- All `can()`/`grant()`/`revoke()`/`consumeApproval()` calls audited

## What is NOT done (by design, local-first)
- No server-side secret storage (no backend)
- No OS keychain integration (web only; desktop packaging M7 may add keychain)
- No secret rotation UI beyond revoke/delete
- No secret export in recovery bundles (secrets excluded from backup)

## Test evidence
- `pnpm test` — all packages pass including `@layouthero/secrets` (encrypt/decrypt/revoke/expiry)
- `isCredentialLeak()` detects: `sk-*`, `AIza*`, `ghp_*`, `Bearer *`, `user:pass@host`

## Gaps (tracked)
- Endpoint allowlist is empty by default (any HTTPS host allowed) — provider config is user-controlled; SSRF blocklist not enforced for local-first (see THREAT-MODEL T-03)
- Master key persisted in localStorage (browser-bound; acceptable for local-first, not for shared devices)
