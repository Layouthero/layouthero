# AI, MCP and host integrations

Sections marked "implemented" and the section "Code and Git (CLI)" describe what works. The others are design notes.

## Provider gateway

Define a provider interface for streaming messages, structured output, tool calls and cancellation. Discover capabilities (vision, context, tool calling, output schema) per model and fail explicitly when unsupported. Initially target an OpenAI-compatible endpoint, a native Anthropic or Gemini adapter and a mock provider. Additional providers and local endpoints follow verified compatibility. Keep providers replaceable.

User configuration includes provider type, base URL where applicable, model ID, capability overrides and limits. Secrets must be stored separately from project documents. Show estimated/actual costs only where supported and label estimates. Never imply that a chat subscription automatically includes API access.

## MCP server

Expose versioned, schema-validated tools. Proposed names:

| Tool | Purpose |
| --- | --- |
| get_document | Read scoped project metadata and revision |
| get_selection | Read selected nodes |
| get_node_tree | Read bounded subtree |
| propose_operations | Validate proposed batch and return a preview/diff |
| apply_operations | Apply approved batch against expected revision |
| get_history | Read authorized change history |
| export_design | Export an authorized selection or document |

The server should provide project resources and structured errors. Use the official MCP SDK; remote transport and authentication must follow the supported MCP specification. Local stdio integration requires a trusted local process, not browser execution.

### Approving an agent's change (implemented for `mcp serve`)

`<document>` is a `.lhproj` file as the app downloads it, or the document alone as JSON. An applied change is saved in the same form; a `.lhproj` keeps its images and its brief.

The agent is not told of private, confidential or hidden layers, nor of anything inside them: `inspect`, `audit`, `colors` and the answers of `propose`, `change_color`, `rename_layers` and `apply` leave them out and say how many there are, and an operation that names one is answered as if there were no such layer. `mcp serve --include-hidden` shows the hidden ones; private and confidential ones are never shown. This is the rule of the built-in assistant. It covers what the server says, not the file: a program that can read the file reads all of it. A change to something visible can still reach withheld layers inside it (deleting a frame deletes them); the person's preview before approval shows everything.

Changes that reach across a file are planned by the server, so the agent sends a rule and not the commands:

- `colors` lists the colors in use, and the ones close to a given one.
- `change_color` changes one exact color in fills, gradient stops, strokes, shadows, text, components, instances, saved styles and page canvases, and in the tokens the agent names (`variables`), also in the values of their modes and in shadow tokens. The answer names the places and what is left because it is locked or from a library release. It says how many layers are withheld in the whole design, but not whether one of them has this color.
- `rename_layers` renames by find and replace, letter case or a numbering pattern, on all pages, one page or given layers, and returns every new name. A regular expression is stopped after 2 seconds.

Each makes an ordinary proposal: the same approval, one undo step, at most 500 operations. A larger change is refused with the counts, and a person makes it in the editor.

A client of `layouthero mcp serve --file <document>` can propose, but `apply` needs a person's approval. The person gives it in their own terminal:

```
layouthero mcp approvals list --file <document>
layouthero mcp approvals approve <proposal> --file <document>
layouthero mcp approvals reject|revoke <proposal> --file <document>
```

`approve` shows every changed value and the exact operations, then asks for a typed phrase; it refuses redirected input or output. The approval covers that one proposal, project and revision, works once and expires after 15 minutes. A revoked approval is refused on the agent's next call. Requests and decisions are files in `~/.layouthero/mcp-approvals`, readable by that user only, and are removed when the server closes.

The server never writes over work it has not read. If the document file was changed by another server, the app or a person, `propose`, `change_color`, `rename_layers` and `apply` answer `DOCUMENT_CHANGED`, nothing is written, and the server says so on stderr. The agent then calls `reload`, which reads the file again and drops open proposals, and proposes anew. While saving, the server holds `<document>.lock`; if a killed server left it behind, saving answers `DOCUMENT_BUSY` until a person deletes it.

Limits: the web app cannot show or decide these requests, because there is no channel between it and the process. The separation holds against the MCP client, not against another program running as the same user with access to a terminal or the home folder, for example an agent with an unrestricted shell. Such a program can also edit the document file directly.

### Missing fonts (implemented for the CLI and `mcp serve`)

A font is missing when the document names a family or a face that is neither bundled nor in the project.

```
layouthero fonts missing <document>
layouthero fonts replace <document> --replace "<missing name>=<typeface>" [--replace ...] [--engine <wasm>] [--yes]
```

`missing` prints each name with its uses and the typefaces that can replace it, and exits with 2 when there is one. `replace` says how many layers change, which places stay (locked layers, defaults of component properties) and which letters the new typeface lacks, then writes the file after a typed `yes`, or with `--yes`. Letters of bundled typefaces are read from the engine; without one the command says that they were not checked. Over MCP, `missing_fonts` reads and `replace_fonts` (`{"replacements": [{"from", "family"}]}`) makes a proposal with the same facts, which needs the person's approval like any other. Published releases of a library are not changed.
`export_picture` answers with a picture of layers or of an export area, drawn by the engine as `layouthero picture` draws it, and writes no file. It reads only, so it needs no approval. An answer has at most 16 megapixels and 4 MiB. A hidden layer among several chosen ones is left out and named (`hidden` in the answer); a choice with nothing shown in it is refused. A layer the engine cannot draw is named in `leftOut`. A design with an SVG image is refused: only the editor draws those. With `format` svg (`--out name.svg`) the file holds shapes, and the answer names every layer part that is in it as a picture or left out. With `trim` (`--trim` on the command line) the picture is drawn at the size asked for and then cut to the pixels that are not fully transparent, before any background is laid under it; the limits are those of the uncut picture, and a picture with nothing in it is refused.

In that picture a private or confidential layer is a flat grey box of its own size: nothing of what is in it, and none of its effects, is drawn. What such a layer holds does not move the layers beside it, and the answer counts the boxes in `greyed`. Such a layer, or a hidden one, cannot be chosen as the picture (`--include-hidden` opens the hidden ones): the answer is that no layer has that name. A box has the size the file stores for its layer: nothing in it is measured for the picture. A person's own picture, from the editor or from `layouthero picture`, draws everything.

`export_all` answers with one ZIP of every file that the export rows of the design ask for, drawn the same way, and writes no file. With `list_only` it answers with the names and with the files that will be missing, and why. `only` takes IDs or names of layers and areas. It leaves out hidden layers. A private or confidential layer has no file and no name in the answer, and is a grey box inside another layer, as in `export_picture`. A ZIP has at most 500 files and 4 MiB. The command `layouthero export-all <design> --out <folder|file.zip>` writes the files for a person and never over a file that is there; it leaves private and confidential layers out unless `--include-private` is given.

`export_assets` answers with one ZIP of what the design hands over, and writes no file: the files of the export rows (the same bytes as `export_all`), a small frame, group or component made only of shapes as an icon (SVG, under `icons/`), each stored picture once (under `pictures/`), and `manifest.json` with the path, kind, name, page, pixel size and byte count of each file and the reason for each missing one. A stored picture goes without the data a camera or a program wrote beside its pixels; its pixels, colour profile and orientation stay. Icons by size and content are a guess. With `list_only` it answers with the list and the paths. `only` takes keys, IDs or names from that list. It treats hidden, private and confidential layers as `export_all` does. A ZIP has at most 500 files and 4 MiB. The command `layouthero export-assets <design> --out <folder|file.zip>` writes the same files and never over a file that is there. A stored picture whose data cannot be removed is left out and listed as missing. The command leaves private and confidential layers out unless `--include-private` is given.

### Access over HTTP (implemented for `mcp serve --http`)

Off by default. For a program on the same computer that cannot start the server itself:

```
layouthero mcp serve --file <document> --http [--port <n>] [--minutes <n>]
layouthero mcp remote list|revoke [<id>] --file <document>
```

The server listens on 127.0.0.1 only and speaks the MCP Streamable HTTP transport with JSON answers: `POST /mcp`, no event stream. It needs a terminal, because it shows the access token there once; it refuses to start with redirected output. The client sends `Authorization: Bearer <token>` and, after `initialize`, the `Mcp-Session-Id` it received. A token in the address is not accepted. Requests with an `Origin` header (web pages) or another `Host` name (DNS rebinding) are refused. A session ends after 15 idle minutes, the access after 60 minutes (`--minutes`, at most 480), on `mcp remote revoke`, or when the server stops. The tools, scopes and approvals are those of stdio.

Limits: one token per server start, so revoking ends every client of that server. The connection is not encrypted, which on loopback is visible only to an administrator of the computer. The LayoutHero web app cannot connect to it, because it is a web page.

## Code and Git (CLI)

Compare a design with the components of a local Git repository, and write a page that uses them:

```
layouthero code check <design> --repo <dir> --mapping <mapping.json> [--base <branch>] [--page <name>] [--app <address>] [--pin]
layouthero code propose <design> --repo <dir> --mapping <mapping.json> --into <path.tsx> --branch <new> --out <change.json> [--include-private]
layouthero code apply <change.json> --repo <dir> [--only <path>]...
```

The mapping names, per design component, the file, the exported component and which design property fills which code property:

```json
{"components": [{"designId": "…", "path": "src/Button.tsx", "exportName": "Button", "props": {"label": "Caption", "tone": "Tone"}}]}
```

`check` reads the files of the branch's commit, not the working folder. A removed file or export, a missing required property and a component without a mapping are listed with the layers that use them; with `--app` each has a link that opens that layer. A mapping is valid for one commit: `--pin` confirms it for the current one when nothing else is wrong, and writes only the mapping file. `propose` does the same check first and generates nothing when it fails. `--include <folder>=<path>` adds the text files of a folder, for example an export. `propose` leaves out layers marked private or confidential, like `export` and `bundle`; `--include-private` includes them. `apply` shows the repository, branch, commit and exact diff and asks for a typed phrase on a terminal. It then writes one commit on a new local branch. If the base branch has moved, it stops and asks for a new `propose`.

Git never opens the repository itself: commands run in an empty temporary repository that borrows its object folder. Hooks, filters and settings of the repository therefore cannot run, and the working folder, the index and existing branches are not written.

Limits: required and optional properties are read from a plain TypeScript interface or type; types of values are left to your compiler. Repositories whose data lives in another folder (linked worktrees, submodules, borrowed objects) are refused. No tests are run on the new code, nothing is pushed, and no pull request is opened.

### A page as a project

```
layouthero code import <page.html> --out <new folder> [--root <folder>] [--width <px>]
```

Reads the page and the style sheets inside its folder as text and writes `page.lhproj` with frames and text layers, `source-map.json` (layer to DOM path) and `report.json`. Scripts are not run, nothing is fetched, and files outside the folder are not opened. Images, margins, borders, line heights, fonts other than Inter, hover states and rules for other widths are not imported; each one found is in the report.

### A design and its implementation

```
layouthero code compare <design> --dir <folder> [--file index.html] --out <new folder>
layouthero code compare <design> --url <address> --allow <origin> --out <new folder>
          [--widths 390,768,1440] [--revision <n>] [--page <page>] [--frame <frame>] [--map <source-map.json>] [--tolerance <px>] [--font "<family>=<file>"]
```

Draws the design's HTML export and the page in the same Chromium and writes `report.md`, `report.json` and pictures per width. A shift is reported where it starts (space before, side inset, space after, size), with the element, layer, component and difference. On macOS both are drawn with `-webkit-font-smoothing: antialiased`, so a page with another value of it is no difference. Layers are found by the source map of `code import`, by `data-lh-layer="<layer id>"`, or by the classes of a LayoutHero export. The exit code is 0 only for a match.

The page's scripts are not run, and the browser itself has no network: each request is a GET made by the CLI to an origin named with `--allow`, checked again after every redirect. Other requests are refused and listed. Addresses in a private network are refused. No design data, cookies or credentials are sent. When the design's font is missing on either side, or something still moves after 6 seconds, the result is `unreliable`.

Limits: a page that needs its scripts to show content is compared without that content. It needs Playwright with Chromium next to the program.

### Difference check in CI

```
layouthero check <design> --baseline <dir> --out <new folder> [--previous <dir>]
layouthero check approve <design> --baseline <dir>
```

`check` draws every screen with the engine and compares it with the approved pictures in the baseline folder. The report names changed tokens and affected screens; the exit code is 2 for any difference. It never writes the baseline. `check approve` shows the same report, asks for a typed phrase on a terminal and records who approved and when. A picture or value changed without `approve` is reported; with `--previous` (the baseline of the target branch) the report also says that the approved pictures changed. `examples/design-check` shows the use in CI.

The pictures contain the images of a `.lhproj`: image layers and image fills, also inside component instances. An image the command line cannot draw (SVG, which only the app converts to pixels; a damaged file; a file the design does not have) is a striped placeholder in the picture, and the report names the page, the screen, the layer and the reason under "Images not in the pictures" (`images_not_drawn` in `report.json`). Such an image does not change the exit code by itself. A layer the engine cannot draw at all is missing from the picture; the report names it under "Layers not in the pictures" (`layers_not_drawn`), also without changing the exit code.

Limits: the approval is a record, not a signature. Somebody who can write to the repository can forge it, so review changes of the baseline folder in the pull request. The report is on the page of the CI run and in its artifact; no comment is posted.

## MCP client

Allow explicitly configured servers with scoped capabilities. List tools before granting access; treat tool output as untrusted. Deny external writes or disclosure by default, require user confirmation where appropriate, and support disconnect/revocation. Use a separately installed local bridge for local tools; bind it to loopback with authenticated sessions and origin checks.

## Example operation (illustrative, not a published schema)

```json
{
  "expectedRevision": 12,
  "operations": [
    {
      "type": "updateNode",
      "nodeId": "frame-1",
      "patch": {"name": "Dashboard"}
    }
  ]
}
```

Validate size, node references, allowed properties and permissions. Return an explicit conflict or validation error rather than partial mutation. Test denial, malformed inputs, replay/conflicts, cancellation and rollback.

## Figma and Penpot

Start with isolated plugin spikes. Record each host's API constraints, authentication, required permissions and supported node types. Import/export adapters must report loss of fidelity and preserve attribution. No full interoperability claims until tested on representative fixtures.
