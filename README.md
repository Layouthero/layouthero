# LayoutHero

**An open-source design tool for interfaces. It runs in the browser and keeps your projects on your own device.**

[![License: AGPL-3.0-only](https://img.shields.io/badge/License-AGPL--3.0--only-blue.svg)](LICENSE)

**[Open the editor](https://app.layouthero.app)**, free and without an account.
[Website](https://layouthero.app) with a guide, examples and the changelog.

![The Design step: layers on the left, a page for desktop and phone on the canvas, exact values on the right](docs/images/editor.webp)

> **Status: pre-alpha.** The editor works and is covered by tests. The file format may still gain fields, so keep copies of your projects as `.lhproj` files. Use a recent Chrome or Edge on a computer; other browsers and phones are tested less.

## What it does

- **Canvas** drawn by an own engine in Rust and WebAssembly: frames, text, shapes, paths, pictures, auto layout, sizes for different screen widths.
- **Design system**: components with variants and slots, tokens with modes, text styles.
- **Five stages of a project**: Plan (brief and list of screens), Explore (directions side by side), Design, Review (checks of contrast, layout and texts) and Deliver.
- **Prototype**: links between screens, transitions, preview at the size of a device.
- **Export**: HTML and CSS, React, Tailwind, pictures and tokens. The export says what it could not carry over.
- **Command line and MCP server**: an agent may read a design and propose a change; a person approves it.
- **AI is optional**: bring a model that runs on your own computer. Nothing is sent without your consent, and everything else works without a model.
- The interface speaks Polish and English and works with the keyboard.

Not in this version: shared editing, cloud storage and import of Figma files.

There is no account, no telemetry and no server. A hosted version with accounts and teams is planned as a separate product; this editor does not need it.

## Run it

You need Node.js 22, pnpm 9.15 and Rust (the version is pinned in `rust-toolchain.toml`).

```sh
git clone https://github.com/whereapp/layouthero.git
cd layouthero
pnpm install --frozen-lockfile
rustup target add wasm32-unknown-unknown
cargo build --locked --release -p lh-adapter --target wasm32-unknown-unknown
pnpm --filter web run dev
```

To serve the built app yourself, use `docker compose -f docker/docker-compose.yml up -d`. The container holds static files only.

## Where things are

| Folder | Content |
|---|---|
| `apps/web` | the app (TypeScript, React, Vite) |
| `packages/core` | document model, commands, undo, file format |
| `packages/renderer` | bridge to the engine |
| `packages/export`, `packages/handoff` | code and pictures from a design |
| `packages/cli`, `packages/mcp*` | command line, MCP server and client |
| `packages/quality`, `packages/proposal`, `packages/provider` | checks, proposals of changes, connections to models |
| `benchmarks/native` | the engine (Rust) |

[Architecture](ARCHITECTURE.md) explains how they work together. [Integrations](docs/integrations.md) describes the command line and MCP.

## Check a change

```sh
pnpm run typecheck
pnpm test
pnpm run build
cargo test --locked --workspace --all-targets
```

Tests in a browser need `pnpm exec playwright install chromium` once.

## Take part

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: code from outside is merged only after a contributor agreement, and the text of that agreement is not final yet. Reports of errors and ideas are welcome now in [Issues](https://github.com/whereapp/layouthero/issues). Report a security problem as [SECURITY.md](SECURITY.md) says, not in an issue.

## License

Copyright (c) 2026 whereapp. [GNU Affero General Public License v3.0 only](LICENSE), see [LICENSING.md](LICENSING.md). Third-party parts keep their own licenses, listed in the app and in `apps/web/public/THIRD-PARTY-NOTICES.txt`. LayoutHero is independent and not affiliated with Figma, Penpot, Sketch or Adobe.
