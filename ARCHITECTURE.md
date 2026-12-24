# Architecture

```text
 app (apps/web)      command line      MCP server
        \                 |               /
         commands and transactions (packages/core)
                          |
                  document (JSON, versioned)
                 /        |          \
      engine (Rust)    export      checks and proposals
```

## The document

One versioned JSON document holds pages, layers, components, tokens and references to pictures. Layers have stable ids. A field that older programs do not know is listed in `required_features`, so they refuse the file instead of damaging it. The format is described in [DOCUMENT-COMMANDS.md](docs/native-engine/DOCUMENT-COMMANDS.md).

## Commands

Every change goes through a validated command in `packages/core`: the interface, the assistant, the command line and MCP use the same ones. A batch applies whole or not at all, against an expected revision, and can be undone.

## The engine

`benchmarks/native` holds the engine in Rust: layout, text, drawing. The app loads it as WebAssembly, the command line as a program. The same document gives the same picture in both. The document is the source of truth; the picture is only its projection.

## Storage

Projects live in IndexedDB of the browser with a journal of operations. A `.lhproj` file carries a project with its pictures. A second tab that saved first is noticed, and both versions can be kept.

## Data that leaves the device

Every request passes one gate (`packages/secrets/src/dataFlows.ts`). It blocks flows it does not know, destinations that were not allowed and kinds of data that a flow may not carry. See [privacy-data-flows.md](docs/security/privacy-data-flows.md).

## Optional areas

`apps/web/src/extension/addOn.ts` names the places that a separate area may fill when its folder is present at build time. This repository contains none, and the editor works without them.
