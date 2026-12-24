# Source / version / notice register (N0-03 / N0-11)

Purpose: record exact crate selection before any import into the native engine runtime. This is evidence for the license/audit gate; it is NOT a production lockfile and NOT an approval to ship.

Rule: no crate is imported until its root + transitive license texts are fetched, SPDX recorded, native+wasm build verified, and `cargo audit` clean (or mitigations recorded). No OpenPencil/editor-engine runtime dependency under any target.

Format per crate:
- name: crates.io name
- version: exact resolved version (candidate)
- targets: native / wasm32-unknown-unknown / both
- spdx: root license (verified against LICENSE file text)
- ffi_unsafe: FFI / unsafe surface and whether it crosses into lh-core
- fallback: behavior if this crate is rejected/omitted
- notices: path to fetched LICENSE text(s) in deps/notices/
- notes: build/audit observations

## Resolved candidates (crates.io, verified 2026-12-16)

- name: serde
  version: 1.0.230
  targets: both
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: none
  fallback: none
  notices: deps/notices/serde-1.0.230_LICENSE-MIT, deps/notices/serde-1.0.230_LICENSE-APACHE
  notes: canonical serialization; builds native + wasm

- name: serde_json
  version: 1.0.157
  targets: both
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: none
  fallback: none
  notices: deps/notices/serde_json-1.0.157_LICENSE-MIT, deps/notices/serde_json-1.0.157_LICENSE-APACHE
  notes: JSON I/O; builds native + wasm

- name: thiserror
  version: 2.0.21
  targets: both
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: none
  fallback: none
  notices: deps/notices/thiserror-2.0.21_LICENSE-MIT, deps/notices/thiserror-2.0.21_LICENSE-APACHE
  notes: error type; builds native + wasm

- name: uuid
  version: 1.29.3
  targets: both (wasm requires `js` feature on getrandom)
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: none
  fallback: none
  notices: deps/notices/uuid-1.29.3_LICENSE-MIT, deps/notices/uuid-1.29.3_LICENSE-APACHE
  notes: stable IDs; builds native + wasm

- name: getrandom
  version: 0.4.4
  targets: both (wasm `js` feature)
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: low (OS randomness); does not cross into lh-core
  fallback: none (uuid v4 needs RNG source)
  notices: deps/notices/getrandom-0.4.4_LICENSE-MIT, deps/notices/getrandom-0.4.4_LICENSE-APACHE
  notes: RNG for uuid; builds native + wasm

- name: wgpu
  version: 31.0.1
  targets: native (Metal/DX12/Vulkan), wasm (WebGPU adapter subject to browser support)
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: low (FFI to native GPU APIs); does not cross into lh-core — adapter boundary only
  fallback: CPU reference adapter
  notices: deps/notices/wgpu-31.0.1_LICENSE-MIT, deps/notices/wgpu-31.0.1_LICENSE.APACHE
  notes: browser WebGPU capability not universal; test actual adapters, no universal GPU parity claim

- name: vello
  version: 0.12.1
  targets: native (GPU compute-centric 2D renderer)
  spdx: Apache-2.0 / MIT (dual)
  ffi_unsafe: moderate (wgpu compute/shaders); adapter boundary only
  fallback: own tessellation on wgpu (restricted shape subset)
  notices: deps/notices/vello-0.12.1_LICENSE-MIT, deps/notices/vello-0.12.1_LICENSE-APACHE
  notes: native-only GPU raster option

- name: tiny-skia
  version: 0.12.0
  targets: native, wasm32-unknown-unknown
  spdx: BSD-3-Clause
  ffi_unsafe: low
  fallback: none
  notices: deps/notices/tiny-skia-0.12.0.txt
  notes: CPU raster alt; builds native + wasm

- name: harfbuzz_rs
  version: 3.0.1
  targets: native (links libharfbuzz C); wasm32-unknown-unknown LIKELY FAILS (C FFI, no system libharfbuzz in browser)
  spdx: MIT
  ffi_unsafe: moderate (C FFI to libharfbuzz); must NOT cross into lh-core — adapter boundary only
  fallback: audited pure-Rust shaper (e.g. sigilbuzz) for deterministic/no-FFI path
  notices: deps/notices/harfbuzz_rs-3.0.1.txt
  notes: native-only text shaping; sigilbuzz is the wasm path

- name: sigilbuzz
  version: 0.24.0
  targets: native, wasm32-unknown-unknown (pure Rust, no runtime deps)
  spdx: Apache-2.0
  ffi_unsafe: none (pure Rust)
  fallback: none
  notices: deps/notices/sigilbuzz-0.24.0_LICENSE, deps/notices/sigilbuzz-0.24.0_LICENSE-APACHE
  notes: pure-Rust shaper; builds native + wasm

- name: wasm-bindgen
  version: 0.2.130
  targets: wasm32-unknown-unknown only
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: low (JS FFI bridge); adapter boundary only
  fallback: none (wasm bridge only)
  notices: deps/notices/wasm-bindgen-0.2.130_LICENSE-MIT, deps/notices/wasm-bindgen-0.2.130_LICENSE-APACHE
  notes: browser bridge only

- name: image
  version: 0.25.10
  targets: native, wasm32-unknown-unknown
  spdx: MIT / Apache-2.0 (dual)
  ffi_unsafe: low (pure Rust encoders/decoders)
  fallback: none
  notices: deps/notices/image-0.25.10_LICENSE-MIT, deps/notices/image-0.25.10_LICENSE-APACHE
  notes: PNG export (N0-08); builds native + wasm

## Not allowed (hard exclusion)
- @open-pencil/* — no OpenPencil runtime dependency
- Any competing app/engine SDK
- The benchmark crate (benchmarks/m0/openpencil) bundled in shipping binaries
- A second full rendering framework solely for a UI control

## Verification status (2026-12-16)

### Build verification — DONE
- Native (aarch64-apple-darwin): all crates build
- WASM (wasm32-unknown-unknown): serde, serde_json, thiserror, uuid, getrandom, tiny-skia, sigilbuzz, image, wasm-bindgen all build
- harfbuzz_rs NOT built on wasm (links C libharfbuzz; unavailable in browser) → native-only text shaping; sigilbuzz is the wasm path
- wgpu on wasm: adapter-limited (WebGPU subject to browser support)

### cargo audit — DONE (toolchain 1.100.1)
- Command: `cargo audit` (cargo-audit v0.23.0, rustc 1.100.1)
- Advisory DB: 1651 security advisories loaded
- Scanned: 266 crate dependencies
- Result: 0 vulnerabilities found
- Warning: 1 allowed warning — `paste` 1.0.15 unmaintained (RUSTSEC-2024-0436, no fixed upgrade available)
  - `paste` is a transitive dependency, not a direct dependency. No direct action required; monitor for future updates.

### License texts — FETCHED
- All 12 candidate crate LICENSE texts fetched from local cargo registry cache
- Stored in `benchmarks/native/deps/notices/`
- SPDX verified against actual LICENSE file text (no longer "(verify)")

### Remaining before import
- [x] cargo audit clean on transitive closure — DONE (1 unmaintained warning for transitive `paste`, acceptable)
- [x] License texts fetched & SPDX verified — DONE
- [x] Maintainer reviews allowlist before any import — APPROVED 2026-12-16 (`allowlist.md`)
- [x] ADR-0002 maintainer approval — ACCEPTED 2026-12-16 (`docs/adr/0002-native-engine-direction.md`)
