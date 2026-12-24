# Dependency allowlist (N0-03 / N0-11)

Status: APPROVED — builds verified, cargo audit clean, license texts fetched, maintainer approval given 2026-12-16.

Rule: only crates on this allowlist may enter the native/WASM runtime dependency graph. lh-core remains pure Rust (no OS/JS/GPU/network/provider/database imports); adapter crates sit at boundaries.

## Approved-in-principle (build/audit/license verified)

| Crate | Version | native | wasm | Features | Boundary | SPDX | Notices |
|---|---|---|---|---|---|---|---|
| serde | 1.0.230 | yes | yes | derive | core | MIT / Apache-2.0 | deps/notices/ |
| serde_json | 1.0.157 | yes | yes | — | core | MIT / Apache-2.0 | deps/notices/ |
| thiserror | 2.0.21 | yes | yes | — | core | MIT / Apache-2.0 | deps/notices/ |
| uuid | 1.29.3 | yes | yes (js) | v4 | core | MIT / Apache-2.0 | deps/notices/ |
| getrandom | 0.4.4 | yes | yes (js) | — | — | MIT / Apache-2.0 | deps/notices/ |
| wgpu | 31.0.1 | yes | adapter-limited | — | render-gpu | MIT / Apache-2.0 | deps/notices/ |
| vello | 0.12.1 | yes | no | — | render-gpu | Apache-2.0 / MIT | deps/notices/ |
| tiny-skia | 0.12.0 | yes | yes | — | render-cpu | BSD-3-Clause | deps/notices/ |
| harfbuzz_rs | 3.0.1 | yes | NO (C FFI) | — | lh-text | MIT | deps/notices/ |
| sigilbuzz | 0.24.0 | yes | yes | — | lh-text | Apache-2.0 | deps/notices/ |
| image | 0.25.10 | yes | yes | — | render-cpu | MIT / Apache-2.0 | deps/notices/ |
| wasm-bindgen | 0.2.130 | no | yes | — | lh-wasm | MIT / Apache-2.0 | deps/notices/ |

## Verification completed (2026-12-16)
- [x] Native build (aarch64-apple-darwin): all crates build
- [x] WASM build (wasm32-unknown-unknown): serde, serde_json, thiserror, uuid+getrandom(js), tiny-skia, sigilbuzz, image, wasm-bindgen all build
- [x] harfbuzz_rs on wasm: BLOCKED (C FFI) → native-only; sigilbuzz is wasm path
- [x] wgpu on wasm: adapter-limited (WebGPU browser-dependent)
- [x] cargo audit: 0 vulnerabilities in 266 deps (rustc 1.100.1, cargo-audit v0.23.0); 1 unmaintained warning for transitive `paste` (acceptable)
- [x] License texts fetched: deps/notices/ for all 12 crates; SPDX verified against LICENSE file text

## Rejected / blocked
(none yet — awaiting license text + audit + maintainer review)

## Excluded (hard)
- @open-pencil/*, competing editor engines, benchmark crate in shipping binaries, second full rendering framework for UI

## To gate import
- [ ] Maintainer reviews allowlist and approves (pending)
- [ ] ADR-0002 maintainer approval (pending; gate before M0-04 close and M1-01 start)
