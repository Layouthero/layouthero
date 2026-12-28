# Privacy data-flow register (SE06)

> The **privacy policy text** for users is a separate legal document and remains
> **DRAFT — pending maintainer/legal approval**. This register is the engineering
> artifact required by SE06: it maps the data flows that actually exist at this
> revision, with recipient, verifiable basis, retention and deletion path per
> category. It is enforced by `packages/secrets/src/dataFlows.ts`
> (`createDataFlowGate`): unknown or disabled flows are blocked before sharing.

## Flow register (current, local-first pre-alpha)

| Category | Data | Recipient | Purpose | Basis / verification | Retention | Deletion |
|---|---|---|---|---|---|---|
| local-project | Documents, assets, history (IndexedDB v2 / local files) | none — local only | Editing user's own designs | Local processing; inspect `apps/web/src/storage/indexedDbRepository.ts` (no network sync in local mode) | Until user deletes project / clears storage | Project delete removes document, assets, history keys |
| local-secrets | Provider credentials (AES-GCM-256 encrypted) | none — local only | Optional provider auth | User enters credential; verify `packages/secrets` store keeps ciphertext only | Until revoked/expired/deleted | `SecretStore.delete` / `deleteByScope`; revocation makes value unrecoverable |
| provider-request | Context excerpts sent to a user-configured AI endpoint | User-configured endpoint only (allowlisted per profile, SE11) | Explicitly requested AI assistance | Explicit opt-in per session/profile; endpoint checker + secret scope + consent gate | Provider policy (external); local session history only | Revoke/delete endpoint secret; clear history; provider-side per its policy |
| diagnostics | Crash reports a person agreed to keep (at most 5, localStorage); the report or support form saved as a file (SE07/GO11) | none — local only; no intake address, nothing is sent | Let the person describe a crash or problem with a file they control | Consent per report after reading the exact content (apps/web/src/support tests) | Until consent is withdrawn or browser storage is cleared; saved files are the person's own | Withdraw consent (error screen or support form); cancelling a preview stores nothing |
| logs | Session/operation logs; self-host `access_log off` | none — local only | Debugging, undo/audit | Local-only; QUALITY.md self-host config; no telemetry calls | Session lifetime; journal compaction (RS02/RS05) | Clear storage / delete local log files |
| backups | Local pre-migration copies, restore drills | none — local only | Recovery | Local copies of user's own data; `migrateWithBackup`, C5-02 restore drill | Until superseded/removed | Delete local backup files |
| agent-access | Optional access of a program on this computer to one document file through `layouthero mcp serve --http`: names, structure, findings, proposed changes | The program the user gives the token to, over 127.0.0.1 | Let an agent read the document and propose changes a person approves | Off unless started with `--http`; inspect `packages/cli/src/httpTransport.ts` | 60 minutes by default (at most 8 hours), or until revoked or stopped | `layouthero mcp remote revoke --file <document>`; stopping the server removes its files |
| bundled-extension | Optional sample extension: project title and names, kinds, positions, sizes of layers that are neither private nor hidden. The app also asks its own server for the list of withdrawn versions, without project data or cookies | none — local only; the code runs in a closed frame without network | Let the extension propose a change a person approves; stop a withdrawn version | Off until installed and permitted per project; inspect `apps/web/src/extensions/extensionHost.ts` | The extension keeps nothing; permissions and the last list stay in the browser until removed | Uninstall in Review removes the project's record; clearing browser storage removes the list |
| ai-memory | Per project: recent AI runs (the person's own command, ids of public layers, stage, token counts, entered prices, provider host, a digest of the request), the model's answer until someone decides on it, and approved decisions. **Not kept:** keys, the full request, private or hidden layers | none — local only; approved decisions go with an AI request under provider-request | Resume an interrupted run without paying twice, cost of a task, decisions the AI should respect (AI04, AI05, AI09, AI20) | Written only when the person runs AI or approves a decision; `apps/web/src/ai/aiMemory.ts` | The last 50 runs of the browser; decisions until deleted. Never in the project file, an export or a sync | Delete a run or decision, clear the project's AI memory, delete the project. What a provider received cannot be deleted from here |
| ai-recipes | Recipes for comparing two models: name, the person's own command, ids of two saved profiles, attempts and limits. **Not kept:** keys, addresses, layers or content of a document; a text that looks like a key is refused | none — local only; the command goes with an AI request under provider-request when the person runs it | Repeat the same command with two models (AI18, X.16) | Written only when the person saves one; `apps/web/src/ai/aiRecipes.ts` | At most 30 per browser, for all projects, until deleted. Never in the project file, an export or a sync | Delete it in Explore; clear browser storage |
| site-comparison | Reading a web page the user names, to compare it with a design (CLI `code compare --url`). The request asks for the page and its files with GET; **not sent:** design data, cookies, credentials | The website named with `--url` and allowed with `--allow`; it learns the address asked for and the user's network address | Report where an implementation differs from its design (AI17, M9-02.01) | Explicit `--allow <origin>` on every run; `fetchAllowed` in `packages/cli/src/siteBrowser.ts`; redirects and page files only inside the allowed origins, page scripts off | Pictures and report stay in the folder named with `--out` until deleted | Delete that folder; nothing else is stored |
| google-fonts | Downloading a font file the person picked from the list of Google Fonts (github.com/google/fonts at one fixed commit): a GET for that file; **not sent:** design data, cookies, credentials, the address of the page | raw.githubusercontent.com (GitHub); it learns which file is asked for and the user's network address | Show a sample of a chosen typeface and put it into the project (V5-E02) | Off until the person allows downloads in the dialog of project fonts, then only for a chosen file they ask to see or add; `apps/web/src/fonts/googleFonts.ts` | An added file stays in the project; a file fetched only for a sample is held in memory until its family is left; the permission stays in the browser until turned off | Remove the font from the project; turn downloads off in the dialog or clear browser storage |
| installed-fonts | Reading a font file of this computer, only for a face the person chose in Project fonts: the file is read with `blob()`, a face is taken out of a collection by its PostScript name, and the bytes are checked like a file. **Not sent:** nothing — the file never leaves the computer | none — local only; `window.queryLocalFonts` and `InstalledFontsPicker` in `apps/web/src/components/` | Add a font of this computer to the project, with the licence stated there (V5-E03) | Only Chrome and Edge on a computer give access; the permission is asked when the list is opened, and a refusal shows a message with a way to add a file instead | An added file stays in the project like any file; a file that is not added is held only while its family is open | Remove the font from the project; turn off access in the site settings of the browser |
| telemetry | **None collected or sent** | none — flow absent | n/a | Absence of telemetry endpoints; any future flow must register before shipping | n/a | n/a |

## Rules enforced by code

1. Every flow record must name recipient, purpose, verifiable basis, retention
   and deletion (`validateFlowRecord`); incomplete records cannot register.
2. Unknown flows are disabled before sharing (`canShare`/`share` deny).
3. Disabled flows never share; provider requests, diagnostics and telemetry are
   off by default and require explicit enable/consent.
4. Deletion paths reference concrete mechanisms (store deletion APIs, project
   delete, consent withdrawal), not promises.

## Review status

- Engineering register: implemented and tested (`dataFlows.test.ts`).
- User-facing privacy policy, GDPR-style disclosures and any processor
  agreements: **OPEN — pending maintainer/legal approval** (legal text is not
  drafted here beyond this register; no compliance claim is made).

## Enforcement in the product (Stage 3, 2026-12-21)

The register is no longer model-only. Every outbound request of the web app passes
`apps/web/src/secrets/outboundGate.ts` **before** the network:

| Path | Call site | Data classes declared |
| --- | --- | --- |
| AI proposal (Review, Explore, Design dock) | `runAiProposal` in `aiPipeline.ts` | `user-prompt`, `document-context`, `document-text` (only when it fit the size bound), `design-tokens`, `project-decisions` (decisions the person approved), `credentials` (profile key) |
| AI profile probe (Settings → Connections) | `detect` in `routes/Review.tsx` | `none`, `credentials` |
| MCP tool list / call | `buildClient` in `mcp/mcpRuntime.ts` | `tool-arguments` or `none`, `credentials` |
| A file of Google Fonts | `downloadGoogleFont` in `fonts/googleFonts.ts` | `none` |

Rules (`defaultDataFlowPolicies` in `packages/secrets/src/dataFlows.ts`):

- Policy `ai-provider`: loopback destinations only; never `private-layers`, `export-file`, `telemetry`, `diagnostics`.
- Policy `mcp-server`: loopback or the one https host the user allowed; arguments and token only, never document context.
- Policy `site-comparison` (CLI, not the web app): loopback or public addresses, data class `none` only. An address in a private network is refused.
- Policy `google-fonts`: public addresses, data class `none` only; the web gate (`authorizeFontDownload`) holds the host to `raw.githubusercontent.com` and keeps the flow off until the person allowed it.
- Flows without a policy (telemetry, diagnostics, partner pilot, exports) cannot send. Today the app has no such outbound path.
- `provider-request` is switched on by the user's own acts (saving a profile/server, pressing Send/Test/Call); there is no background sending. `setProviderRequestFlowEnabled(false)` blocks every request.
- A blocked request shows a localised error (`ai.fail.outbound_blocked`, `mcp.err.OUTBOUND_BLOCKED`, or the address-policy text) with the technical reason collapsed. Nothing is sent.
- The consent line "Wysyłane do: host (gdzie) · dane: … · dozwolone/zablokowane" (`AiOutboundNotice`) is computed by the same gate (`previewOutbound`), so it cannot promise more than the gate allows.

Secrets: `resolveServiceSecret` is the only way the app reads a vault secret for a service. The service
gateway grants a secret id only to the service that owns it; an id referenced by two saved services is
granted to neither. Audit (`getOutboundAudit`) holds ids and origins only, never values, paths or queries.
