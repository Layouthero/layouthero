# All 65 routes and production states
V3 IDs identify reference mockups only; not production routes. Each has an owning task (some tasks implement a subset at alpha; advanced capabilities are separately deferred). Preserve V3 intent while applying V3.1 shell. General states: default, loading, empty, error, offline, read-only/denied when applicable; specific exceptions below. Design and capture each relevant state before feature signoff. No claim that all state images exist today.

| ID | View | Owner | Interaction | Exceptions / states | Acceptance |
|---|---|---|---|---|---|
| 01 | Welcome | M1-07 | Choose guided, blank or import; route to setup with choice retained. | No login or provider required for local mode. | User can start a blank project without AI. |
| 02 | Workspace setup | M1-07 | Choose local or hosted workspace; validate name and create only on explicit submit. | Name conflict, unavailable storage, invitation invalid. | A created workspace opens with correct access scope. |
| 03 | Work preference | M1-07 | Set Guided, Professional or Developer preference; switch later in settings. | Default Professional if skipped; preferences reversible. | Switching mode changes assistance, never document data. |
| 04 | First project | M1-07 | Create project with platform, starter and units; create initial page atomically. | Invalid name, duplicate, save failure. | Opening created project restores exact platform and starter. |
| 05 | Connect a model | M3-03 | Select provider, enter credential securely, test capabilities, or skip. | Invalid key, timeout, unsupported model, denied permissions. | Successful test is required before connected status; skip works. |
| 06 | Import wizard | M2-02 | Pick file, parse in isolation, report unsupported features, confirm import. | Invalid format, too large, missing fonts, partial fidelity. | No document created until confirmation; diagnostics retained. |
| 07 | Projects home | M1-07 | Open recent project, create/import; show last edited and local/remote state. | No projects, offline remote, deleted project. | One action resumes last working context. |
| 08 | All projects | M1-07 | Search, filter, sort and open; project actions via explicit menu. | Empty results, access revoked, rename conflict. | Search and filters persist; actions honor permissions. |
| 09 | Templates | M2-05 | Preview template with attribution, platform, screens and dependencies; duplicate. | Missing assets, incompatible template version. | Copy has new IDs and leaves source unchanged. |
| 10 | Project overview | M1-07 | Open project status, requirements coverage, pending proposals and last activity. | New project, stale audit, no activity. | Metrics derive from real documents and tasks, not placeholder scores. |
| 11 | Project settings | M1-07 | Edit name/default branch/access settings; warn before visibility changes. | Unauthorized, invalid branch, conflicting settings. | Saved values persist; cancel leaves them unchanged. |
| 12 | Product brief | M6-01 | Edit brief; generate a draft optionally; save as accepted revision. | Unsaved edits, invalid constraints, model unavailable. | Accepted brief becomes scoped agent context with version ID. |
| 13 | Audience & scenarios | M6-01 | Add personas/scenarios and link requirements; mark assumptions. | Missing evidence, duplicate scenario. | Each scenario has a source or explicit assumption label. |
| 14 | Product map | M6-02 | Create/reorder/connect screen nodes; inspect requirements and open linked canvas. | Dangling link, missing frame, invalid connection. | Selecting node opens corresponding editable frame or create-frame action. |
| 15 | Screen inventory | M6-02 | Search screen inventory; create missing screen or state; link to frame IDs. | Unlinked frame, duplicated screen ID. | Coverage recalculates on link changes. |
| 16 | Requirements & traceability | M6-01 | Edit requirement, priority, acceptance evidence and linked screens. | Uncovered requirement, orphan reference. | Every covered requirement links to existing evidence. |
| 17 | Decision memory | M6-01 | Record decision, rationale, source, status, superseded-by; include accepted decisions in AI context. | Conflicting decision, superseded, unapproved. | Agent sees current accepted decision, not obsolete one. |
| 18 | Canvas overview | M1-08 | Pan/zoom, create/select frames, open inspector, save and undo. | Empty canvas, lost asset, read-only project. | Manual frame creation/edit/reload works without model. |
| 19 | Frame & layer editing | M1-09 | Rename/reorder/group/lock/hide nodes; use keyboard alternative to drag. | Locked ancestor, invalid hierarchy/cycle. | Tree and canvas selection synchronized; undo restores hierarchy. |
| 20 | Auto layout | M2-01 | Edit axis/gap/padding/alignment/fixed-fill-hug; recompute geometry. | Impossible constraints, overflow, invalid value. | Layout recomputes deterministically and supports undo. |
| 21 | Responsive lab | M2-05 | Render same document at multiple widths; inspect overflow and select breakpoint. | Unsupported breakpoint, missing fonts, overflow. | Changing canonical node updates all previews; no forked copies. |
| 22 | Typography & text | M1-09 | Edit text, font, style/token, alignment and line-height; show fallback. | Missing font, truncation, unavailable glyph. | Text edits and token references survive export/reload. |
| 23 | Vector & shape tools | M1-09 | Create vector/shape, edit geometry/fill/stroke; snap and constrain. | Unsupported vector commands, invalid path. | Geometry round-trip preserves intended shape within tolerance. |
| 24 | Component instance | M2-04 | Inspect source and variant; override only permitted props; reset override. | Missing source, invalid variant, detached instance. | Source update propagates except intentional overrides. |
| 25 | Asset browser | M2-02 | Search assets, preview license and dimensions, place selection. | Missing asset, import too large, failed download. | Placed node references stable asset ID and license metadata. |
| 26 | Prototype connections | M6-05 | Connect triggers to destinations/overlays; validate missing targets. | Dangling edge, invalid event, circular flow warning. | Preview follows defined connections and supports back navigation. |
| 27 | Present & preview | M6-05 | Present selected start frame; navigate interactions and reset prototype. | No start frame, missing destination. | User tests journey without editing canonical data. |
| 28 | Version history | M1-10 | Compare revisions, name checkpoint, restore with new revision. | Conflicting remote revision, history unavailable. | Restore preserves previous history and can itself be undone. |
| 29 | Keyboard & command palette | M1-10 | Search commands by label/shortcut; show unavailable reason; execute within scope. | No match, shortcut conflict, restricted command. | Keyboard-only access to all supported core commands. |
| 30 | Agent workspace | M3-04 | Compose scoped task; choose provider, context and budget; run or save draft. | No model, empty prompt, budget exhausted. | Run requires explicit scope and credentials; offline mock supported. |
| 31 | Context composer | M3-04 | Select readable nodes, brief, tokens/assets; preview size and destination. | Context too large, forbidden data, stale selection. | Excluded data absent from outgoing model request. |
| 32 | Task run & progress | M3-04 | Stream task status and tool calls; cancel; open resulting proposal. | Timeout, failed tool, cancellation, partial stream. | No canonical mutation during generation; event log records result. |
| 33 | Visual diff | M3-05 | Render before/after from base revision; highlight changed nodes; filter operations. | Stale base, invalid patch, unavailable render. | Diff is generated from actual operations, not unrelated artwork. |
| 34 | Proposal review | M3-05 | Select dependency-valid ops; approve/reject; atomic apply with revision check. | Dependency missing, conflict, permission revoked. | Applied set matches approved set; inverse transaction available. |
| 35 | Agent permissions | M3-06 | Grant read/propose/apply/export scopes by project; expire and revoke. | Unauthorized, denied, expired grant. | Revoked grants fail immediately on next tool call. |
| 36 | Run history & costs | M3-04 | Show per-run usage, model, estimate/actual status and budget; filter history. | Missing provider usage, unknown price, exceeded budget. | Unknown costs marked unknown; estimates not presented as invoices. |
| 37 | Agent error & recovery | M3-04 | Explain error and last safe state; retry/switch provider/keep editing. | Repeated failures, quota, disconnected provider. | Retry uses reviewed context; no duplicated applied operations. |
| 38 | Exploration board | M6-04 | Create distinct directions as separate branches; compare linked briefs and revisions. | No directions, pending generation, failed branch. | Main stays unchanged; direction includes rationale and UX tradeoffs. |
| 39 | New exploration | M6-04 | Define brief, variants, fixed requirements/tokens, budget; launch only after review. | Invalid scope, incompatible provider, budget limit. | Generated directions respect fixed constraints or report violations. |
| 40 | Compare directions | M6-04 | Compare content hierarchy, navigation, flows and screens; annotate differences. | Unequal screen coverage, stale revision. | Comparison aligns same requirement/state across directions. |
| 41 | Branch & merge | M6-04 | Select branch changes; resolve conflicts/dependencies and preview merge. | Conflicting node edits, token collision. | Merge affects exactly reviewed operations; main history preserved. |
| 42 | Exploration details | M6-04 | Read branch rationale, requirements, pros/cons and evidence; approve or archive. | Missing rationale, stale evidence. | Chosen branch decision linked to current brief and revision. |
| 43 | Library overview | M2-03 | Show token/component catalog and usage; open source entry. | Empty library, missing dependencies. | Counts derive from actual library, usage can be inspected. |
| 44 | Color tokens | M2-03 | Edit semantic color token and theme modes; check contrast impact before save. | Invalid color, missing theme value, contrast issue. | Change propagates to token-bound nodes, not local overrides. |
| 45 | Typography tokens | M2-03 | Edit scale, family, weight, line height, letter spacing; preview sample text. | Missing font, invalid values. | All bound text styles update without losing content. |
| 46 | Spacing & radius | M2-03 | Edit spacing/radius tokens; inspect references and affected layouts. | Negative invalid spacing, broken reference. | Token updates affect only referenced properties, undo supported. |
| 47 | Component library | M2-04 | Search/filter components; inspect source, variants and usage; insert instance. | Empty search, inaccessible library. | Inserted instance has source ID and respects allowed variants. |
| 48 | Component variants | M2-04 | Edit variant axes and state properties; validate duplicates and missing combinations. | Invalid combination, conflict, inaccessible state. | Variant switch preserves compatible overrides and semantics. |
| 49 | Token audit & themes | M4-01 | Run token audit; navigate to local overrides; propose link or exception. | Stale results, missing token, unresolved reference. | Fixes are tracked transactions or documented exceptions. |
| 50 | Quality overview | M4-01 | Run deterministic audits for current revision; group findings by severity; separate advice. | Not run, cancelled, stale results. | Changing document marks relevant results stale; no invented score. |
| 51 | Accessibility review | M4-01 | Inspect contrast pair and target size; provide evidence; route to affected node. | Unknown background, manual check required. | Unverifiable checks labeled manual; automated results reproducible. |
| 52 | Coverage matrix | M6-03 | Link required screen states (default/loading/empty/error/offline) to frames; track exceptions. | Missing/unlinked state, requirement not applicable. | Coverage derives from valid links, not manually toggled decorative score. |
| 53 | Responsive audit | M4-01 | Run responsive layout checks at configured widths; reproduce and highlight overflow. | Missing fonts, render failure, breakpoint not applicable. | Reported bounds and viewport are reproducible at same revision. |
| 54 | Review findings & gate | M4-01 | Review blockers/advisories/manual checks; resolve or document exception; evaluate gate. | Stale audit, unresolved blocker, unauthorized exception. | Gate cannot silently pass unresolved blocking checks. |
| 55 | Connection center | M3-08 | List integrations and verified status; connect/revoke; show scope and last test. | Not configured, expired, offline. | No false connected indicators; revocation blocks new calls. |
| 56 | Provider settings | M3-03 | Configure provider securely; validate endpoint/model; test capability and quota. | SSRF blocked, invalid key, unsupported tools. | Secrets never enter document or logs; settings can be revoked. |
| 57 | MCP server setup | M3-07 | Show server URL only when live; auth, transport and scoped tool catalog; copy config. | Server unavailable, auth missing, invalid transport. | External client can read/propose with scoped authorization; denied writes rejected. |
| 58 | MCP client setup | M3-08 | Register MCP client endpoint; discover tools in isolated context; approve scope. | Unsafe endpoint, timeout, incompatible protocol. | Tool access denied until explicit permission; revocation enforced. |
| 59 | Tool registry & logs | M3-08 | Search tool schema, permissions, invocation logs; inspect sanitized errors. | No calls, denied invocation, schema mismatch. | Logs identify revision/action/result without leaking secrets. |
| 60 | Local bridge & plugins | M6-07 | Install bridge/plugin via trusted path; inspect version, permissions and compatibility. | Missing process, origin denied, host API unsupported. | Bridge uses authenticated local channel; unsupported conversions reported. |
| 61 | Handoff overview | M4-03 | Select revision/frames, package specs, decisions and open findings; preview deliverables. | Unresolved blocker, no selection, stale audit. | Handoff references exact revision and reports unresolved limitations. |
| 62 | Inspect & code | M4-02 | Select node; inspect dimensions/layout/tokens/code mapping; copy supported snippet. | Unsupported node, unmapped component. | Generated snippet matches documented supported subset and is labeled otherwise. |
| 63 | Component mapping | M6-06 | Map stable design ID to repository path/export/props; validate source with read permission. | Missing path, ambiguous symbol, outdated mapping. | Mapping has commit/ref and validation status; never rewrites repository automatically. |
| 64 | Export & diagnostics | M4-02 | Select format and settings; preview diagnostics; export artifact from exact revision. | Unsupported element, conversion loss, export failure. | Successful download matches selected format; failure never creates fake success. |
| 65 | Git & delivery checklist | M6-06 | Review proposed files, target branch, tests and unresolved checks; authorize Git actions. | Permission denied, branch conflict, tests not run. | Only explicitly approved changes pushed; PR status verified or reported failed. |
## Additional production surfaces (not counted as original 65)
| Surface | Owner | Required states |
|---|---|---|
| Workspace preferences and shortcuts | M1-05/M1-10 | compact/comfortable, system theme, focus, reset |
| New blank canvas and quick insert | M1-08 | no page content, first frame, keyboard |
| Storage recovery | M1-06 | quota, corrupted checkpoint, export recovery, retry |
| Delete/archive project confirmation | M1-07 | cancel, confirm, undo where supported |
| Multi-select / locked layers / drag invalid | M1-09 | mixed, hidden, invalid insertion, cancellation |
| Color picker, token binding, component overrides | M2-03/M2-04 | invalid, alias, mixed, overridden, detach |
| Import compatibility dialog | M2-02 | partial/unsupported, malformed, cancel, success |
| AI approval / cancel / stale conflict | M3-05/M3-06 | queued, running, review, apply, reject, stale, denied |
| Provider credential & diagnostics | M3-02/M3-03 | missing, invalid, expired, budget, revoke |
| MCP trust and tool scope | M3-07/M3-08 | discovery, deny, approve, timeout, revoke |
| Export dialog and artifact diagnostics | M4-02/M4-03 | invalid target, progress, unsupported, artifact/error |
| Help, shortcut reference, onboarding hints | M5-01 | first use, dismissed, reopen |
| Invite/share, comments and role change | M6-08/M6-09 | invite pending, revoked, read-only, resolved |
| Branch conflict resolution | M6-04 | clean merge, overlap, stale, abort |
| Plugin install & trust | M6-07/M9-01 | permission changes, unsupported version, revoke |
| Desktop file/bridge/update flows | M7-01/M7-02 | offline, denied, migration, rollback |
| Tablet / mobile review and approval | M8-01/M8-02 | drawer, touch, offline, approval, read-only |
## State evidence checklist
For each implemented view: reference ID, task ID, screenshots for relevant states, theme and width, keyboard/focus path, actual tests and deviations. Keep design catalog out of production navigation. Verify no fake actions, samples clearly marked and data shared only with permission.

## Supplemental state references V3.1

All 17 supplemental surface groups now have visual scenarios in production.html; 72 states are indexed in production-manifest.json. They are synthetic demonstrations. Per-route production state evidence and acceptance criteria remain mandatory; do not infer completeness from route rendering.
