# LayoutHero — Threat Model

## Scope
Pre-alpha local-first web application (React/Vite) with optional self-host Docker image, provider adapters (HTTP), MCP server/client, permissions system, SVG/image asset parsing, IndexedDB local storage. No server-side database, no user accounts, no telemetry by default.

## Actors
| Actor | Trust level | Capabilities |
|-------|-------------|--------------|
| Local user (editor) | Trusted | Creates/edits projects, configures providers, exports |
| Imported document/URL | Untrusted | SVG, PNG, JPEG, JSON archives, recovery bundles |
| Provider endpoint | Untrusted | Remote AI/MCP read/propose/apply/render |
| MCP server | Untrusted | External tool results treated as data |
| Plugin / local bridge | Untrusted | Sandboxed, no arbitrary code execution |
| Compromised dependency | Untrusted | Supply chain via npm/cargo |
| Other tenants | N/A | Multi-tenancy not in scope (single-user local) |

## Trust boundaries
1. Editor → command engine → storage (IndexedDB)
2. Remote tool gateway (provider adapter → fetch)
3. Asset parser (SVG/PNG/JPEG validation + sanitization)
4. MCP server/client transport
5. Local bridge (authenticated loopback, origin checks)
6. Deployment (Docker nginx static, no server-side logic)

## Threats and mitigations

| ID | Threat | Asset | Mitigation | Status |
|----|--------|-------|------------|--------|
| T-01 | XSS via imported SVG | Editor DOM | `sanitizeSvg()` strips `<script>`, `on*` handlers, `javascript:`, `data:`, `vbscript:`, `file:`, `foreignObject`, `DOCTYPE`, `ENTITY` (packages/core/src/image.ts, assets.test.ts) | Implemented + tested |
| T-02 | Malicious image (bomb, oversized) | Storage/memory | `validateImage()` magic-byte check, 10 MB cap, dimension checks (image.ts) | Implemented + tested |
| T-03 | SSRF via provider endpoint | Network/internal | Endpoint required; SE11 blocks private/metadata IP literals by default unless an explicit local profile opts in, and metadata addresses are always blocked (packages/secrets/src/endpoint.ts, endpoint.test.ts). DNS-resolution checks remain a runtime concern. | Resolved (SE11, IP literals) |
| T-04 | Arbitrary fetch/redirect | Network | `fetch()` only to configured provider endpoint; no user-controlled arbitrary URL | Implemented |
| T-05 | Secret in project/logs | Secrets | Provider credentials never stored in project JSON, never logged; mock provider + fake endpoints in tests (AGENTS.md, SECURITY.md:17) | Implemented |
| T-06 | Unauthorized tool invocation | Permissions | `PermissionManager`: role scopes, grants, revoke, audit log, one-use approval with revision/digest (permissions/src/manager.ts) | Implemented + tested |
| T-07 | Replay/stale apply | Document integrity | `consumeApproval()` checks expected_revision + operations_digest, single-use, actor match | Implemented + tested |
| T-08 | Malicious MCP output | Editor state | Tool output treated as data, not instructions; isolated render diff, apply/reject (proposal/src/apply.ts, diff.ts) | Implemented + tested |
| T-09 | Decompression bomb (archive/recovery bundle) | Memory | Recovery bundle JSON.parse with size guard; no zip decompression in web (docker image serves static only) | Implemented + tested |
| T-10 | Dependency supply chain | Build | `pnpm install --frozen-lockfile`, Cargo.lock pinned; license/SBOM review (M5-03 SBOM doc) | Review |
| T-11 | No telemetry by default | Privacy | `access_log off` in nginx; no telemetry code; opt-in aggregate only (QUALITY.md:19) | Implemented |

| T-12 | Endpoint block() has no effect on check() | Permissions/endpoints | `check()` creates a fresh endpoint (blocked: false) and never consults the block map. `block()` only affects `isBlocked()`/list. Fix: check() must consult block map by hostname. | Resolved (SE11) |

## Open items
- **T-03 SSRF** (resolved for IP literals by SE11, packages/secrets/src/endpoint.ts): hostnames that resolve to private addresses are not checked statically; DNS-resolution checks remain a runtime concern for hosted deployments.

## Verification
- `pnpm test` — all unit tests pass including SVG sanitization, image validation, permissions, provider errors
- `pnpm run typecheck` — 0 errors
- Threat model tests: `packages/core/src/__tests__/threat-model.test.ts` (new, see below)
