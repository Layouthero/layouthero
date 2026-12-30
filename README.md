<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="LayoutHero" height="48">
  </picture>
</p>

<p align="center">
  <strong>Design interfaces in your browser. See the real layout, and take the real code.</strong><br>
  Open source, no account, and your projects stay on your own device.
</p>

<p align="center">
  <a href="https://app.layouthero.app"><strong>Open the editor</strong></a> ·
  <a href="https://layouthero.app">Website</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

![A heading is edited, then the edge of a desktop page is dragged and its layout follows down to the width of a phone; the page is shown at three widths, and then its CSS](docs/images/demo.webp)

> **Pre-alpha.** The editor works and is covered by tests, but the file format may still gain fields. Keep copies of your projects as `.lhproj` files, and use a recent Chrome or Edge on a computer.

## Why LayoutHero

- **The canvas behaves like a page.** Drag the edge of a frame and the layout follows. One screen can be seen on a phone, a tablet and a desktop side by side.
- **The design ends as code.** Export HTML and CSS, React or Tailwind. The export tells you what it could not carry over.
- **You stay in control.** There is no account and no telemetry. AI is optional, can run on your own computer, and changes nothing until you approve it.

## What works today

| Area | What you get |
|---|---|
| **Canvas** | frames, text, shapes, paths, pictures and auto layout, drawn by our own engine in Rust and WebAssembly |
| **Design system** | components with variants and slots, tokens with modes, text styles |
| **Prototype** | links between screens, transitions, preview at the size of a device |
| **Review** | checks of contrast, layout and texts before you hand the design over |
| **Export** | HTML and CSS, React, Tailwind, pictures and tokens |
| **For agents** | a command line and an MCP server: an agent reads the design and proposes a change, a person approves it |

The interface speaks English and Polish and works with the keyboard.

**Not here yet:** shared editing, cloud storage and import of Figma files. The [roadmap](ROADMAP.md) says what comes next.

## Take part

You do not have to write code to help.

- **Try it and tell us where it hurts.** [Report a problem](https://github.com/layouthero/layouthero/issues/new/choose) or describe what you missed.
- **Say hello or ask.** [Discussions](https://github.com/layouthero/layouthero/discussions) are open, also for a single sentence about your first ten minutes.
- **Show us your design** in [Show and tell](https://github.com/layouthero/layouthero/discussions/categories/show-and-tell). Real projects find the faults that tests do not.
- **Write code.** Read [CONTRIBUTING.md](CONTRIBUTING.md) first: code from outside is merged only after a contributor agreement, and its text is not final yet.

Report a security problem as [SECURITY.md](SECURITY.md) says, not in an issue.

## Run it yourself

You need Node.js 22, pnpm 9.15 and Rust (the version is pinned in `rust-toolchain.toml`).

```sh
git clone https://github.com/layouthero/layouthero.git
cd layouthero
pnpm install --frozen-lockfile
rustup target add wasm32-unknown-unknown
cargo build --locked --release -p lh-adapter --target wasm32-unknown-unknown
node scripts/fonts/fetch-emoji-font.mts   # the emoji, Chinese, Japanese and Korean fonts, downloaded once, each checked against its SHA-256
cargo build --locked --profile encoders -p lh-encode-jpg -p lh-encode-avif --target wasm32-unknown-unknown
pnpm --filter web run dev
```

To serve the built app, use `docker compose -f docker/docker-compose.yml up -d`. The container holds static files only.

<details>
<summary><strong>Where things are, and how to check a change</strong></summary>

| Folder | Content |
|---|---|
| `apps/web` | the app (TypeScript, React, Vite) |
| `packages/core` | document model, commands, undo, file format |
| `packages/renderer` | bridge to the engine |
| `packages/export`, `packages/handoff` | code and pictures from a design |
| `packages/cli`, `packages/mcp*` | command line, MCP server and client |
| `packages/quality`, `packages/proposal`, `packages/provider` | checks, proposals of changes, connections to models |
| `benchmarks/native` | the engine (Rust) |

```sh
pnpm run typecheck
pnpm test
pnpm run build
cargo test --locked --workspace --all-targets
```

Tests in a browser need `pnpm exec playwright install chromium` once.

</details>

[Architecture](ARCHITECTURE.md) explains how the parts work together. [Integrations](docs/integrations.md) describes the command line and MCP.

## License

Copyright (c) 2026 whereapp. [GNU Affero General Public License v3.0 only](LICENSE), see [LICENSING.md](LICENSING.md). Third-party parts keep their own licenses, listed in the app and in `apps/web/public/THIRD-PARTY-NOTICES.txt`. LayoutHero is an independent project.
