// GO14 — route acceptance matrix for the 65 SCREENS.md routes and additional surfaces.
//
// A route passes ONLY when an executed probe against the real component observed
// all three of: entry reached, data change, and output. A catalog link, a
// screenshot, a design mockup or a declaration in this file never counts.
// Words of a probe are not enough either: it also has to compare what was stored
// before and after (`effects`), or the row has to say that it stores nothing.

import { findWorkspaceAction } from "./workspaceFeatureMap";

/** What the repository actually offers for the route (declaration, not proof). */
export type RouteImplementation =
  /** No UI/command in the tree for the declared interaction. */
  | "none"
  /** Code exists, but no probe in this matrix exercises it. */
  | "unprobed"
  /** A probe in this matrix exercises the real component. */
  | "probed";

export type RouteStatus = "pass" | "partial" | "fail" | "unverified" | "unavailable";

export interface RouteDeclaration {
  /** SCREENS.md id ("01".."65") or an additional-surface key ("S01".."S17"). */
  id: string;
  /** Entry path: real route or component the user enters through. */
  entry: string;
  /** Data change the route must produce. */
  dataChange: string;
  /** Output the user (or a downstream consumer) can check. */
  output: string;
  implementation: RouteImplementation;
  /** Probe id registered by the acceptance test; required for "probed". */
  probe?: string;
  /** Parts of the SCREENS.md interaction the real app does not offer. */
  gaps: readonly string[];
  /** The interaction itself stores nothing (a list, a preview); without this a probe has to read a stored effect. */
  readOnly?: boolean;
  /** GO07 inventory ids; a planned one caps the route below "pass". */
  actionIds?: readonly string[];
  note?: string;
}

/** Where a probe read the thing it changed. */
export type EffectPlace = "document" | "database" | "file" | "request" | "settings";

/** Observed evidence returned by a probe; null means "not observed". */
export interface ProbeObservation {
  entry: string | null;
  change: string | null;
  output: string | null;
  /** Places where the content before and after was compared and differs; filled by the runner. */
  effects?: readonly EffectPlace[];
}

export interface RouteResult {
  id: string;
  status: RouteStatus;
  reason: string;
  observation: ProbeObservation | null;
}

export function evaluateRoute(
  declaration: RouteDeclaration,
  probes: ReadonlyMap<string, () => Promise<ProbeObservation>> | null,
  outcome: { observation?: ProbeObservation; error?: string } | null,
): RouteResult {
  const base = { id: declaration.id, observation: outcome?.observation ?? null };
  if (declaration.implementation === "none") {
    return { ...base, status: "unavailable", reason: "no implementation for the declared interaction" };
  }
  if (declaration.implementation === "unprobed" || !declaration.probe) {
    return { ...base, status: "unverified", reason: "implementation exists but no probe exercises it" };
  }
  if (probes && !probes.has(declaration.probe)) {
    return { ...base, status: "fail", reason: `probe ${declaration.probe} is not registered` };
  }
  if (!outcome) {
    return { ...base, status: "fail", reason: "probe was not executed" };
  }
  if (outcome.error) {
    return { ...base, status: "fail", reason: `probe threw: ${outcome.error}` };
  }
  const obs = outcome.observation;
  if (!obs) return { ...base, status: "fail", reason: "probe returned no observation" };
  const missing = (["entry", "change", "output"] as const).filter((key) => !obs[key]);
  if (missing.length > 0) {
    return { ...base, status: "fail", reason: `probe did not observe: ${missing.join(", ")}` };
  }
  if (!declaration.readOnly && !obs.effects?.length) {
    return { ...base, status: "fail", reason: "probe read no stored effect" };
  }
  const plannedAction = (declaration.actionIds ?? []).find(
    (id) => findWorkspaceAction(id)?.rollout === "planned",
  );
  if (declaration.gaps.length > 0 || plannedAction) {
    const why = plannedAction ? `planned action ${plannedAction}` : `${declaration.gaps.length} declared gap(s)`;
    return { ...base, status: "partial", reason: `probe passed core effect; ${why}` };
  }
  return { ...base, status: "pass", reason: "entry, data change and output observed" };
}

export interface MatrixSummary {
  total: number;
  pass: number;
  partial: number;
  fail: number;
  unverified: number;
  unavailable: number;
}

export function summarizeResults(results: readonly RouteResult[]): MatrixSummary {
  const summary: MatrixSummary = {
    total: results.length,
    pass: 0,
    partial: 0,
    fail: 0,
    unverified: 0,
    unavailable: 0,
  };
  for (const result of results) summary[result.status] += 1;
  return summary;
}

const NONE = "none" as const;
const PROBED = "probed" as const;
const UNPROBED = "unprobed" as const;

function row(
  id: string,
  implementation: RouteImplementation,
  entry: string,
  dataChange: string,
  output: string,
  extra: Partial<Pick<RouteDeclaration, "probe" | "gaps" | "readOnly" | "actionIds" | "note">> = {},
): RouteDeclaration {
  return { id, implementation, entry, dataChange, output, gaps: [], ...extra };
}

const NO_UI = "no screen or command in apps/web";

/** Declarations for SCREENS.md 01–65. Titles/owners are read from SCREENS.md by the test. */
export const ROUTE_DECLARATIONS: readonly RouteDeclaration[] = [
  row("01", NONE, "none (/ redirects to /projects)", "none", "none", {
    note: "No own screen of welcome. A blank start, an example and an import are on Projects and New project; a guided start does not exist. See MISSING-VIEWS.md.",
  }),
  row("02", NONE, NO_UI, "none", "none", { note: "Projects live in one local place, so there is nothing to set up. Teams belong to the version with a server. See MISSING-VIEWS.md." }),
  row("03", NONE, "/settings/preferences (theme/density only)", "none", "none", {
    note: "Guided, Professional and Developer do not exist; theme, density and shortcuts are in the settings (S01). See MISSING-VIEWS.md.",
  }),
  row("04", PROBED, "/projects/new", "project persisted in IndexedDB with chosen starter", "reopened document has starter page and assets", {
    probe: "newProjectStarter",
    gaps: ["the size of the first frame (phone, tablet, computer) is tested in projectsNewShell.test.tsx, not here", "no choice of units"],
  }),
  row("05", PROBED, "Settings → Connections → model on this computer", "model picked from the list of the server and stored as the chosen profile", "the list of connections says connected only after a good answer", {
    probe: "connectModel",
    gaps: ["models of cloud services are turned off; only a server on this computer works", "timeout and a model without the needed abilities are tested outside this matrix"],
  }),
  row("06", PROBED, "/p/:id/design/:pageId, Project → Import", "layers of an SVG stored only after the confirmation; a broken file and Cancel write nothing", "what is wrong with the file, in words", {
    probe: "importWizard",
    gaps: ["pictures and archives are tested in files.real.browser.test.ts and designArchive.test.tsx, not here", "missing fonts are named in the editor, not in the drawer"],
  }),
  row("07", PROBED, "/projects", "none (listing)", "seeded project listed with link to /p/:id/plan", {
    probe: "projectsHome",
    readOnly: true,
    gaps: ["state on a server (cloud) is not shown here", "the last stage of a project is reopened by its card; tested in start.real.browser.test.ts, not here"],
  }),
  row("08", PROBED, "/projects search + sort", "none (view state)", "result count and order change", {
    probe: "projectsSearch",
    readOnly: true,
    gaps: ["folders, stars and the archive are tested in projectsLibrary.test.tsx, not here"],
  }),
  row("09", PROBED, "/projects/new starter picker", "none (preview only)", "preview panel with attribution, platform, screens, dependencies", {
    probe: "templates",
    readOnly: true,
    gaps: ["duplicate-from-template effect is probed under screen 04, not here"],
  }),
  row("10", NONE, NO_UI, "none", "none", { note: "A project opens on its last stage. Coverage is in Plan, findings and proposals in Review. See MISSING-VIEWS.md." }),
  row("11", PROBED, "/projects settings drawer (Ustawienia projektu)", "artwork theme light → dark saved", "project reopened from IndexedDB has artwork_theme dark; drawer reload shows dark", {
    probe: "projectSettings",
    gaps: ["a local project has no default branch and no access settings"],
  }),
  row("12", PROBED, "/p/:id/plan", "requirement title edit → brief version + persistence", "version 2 survives remount", {
    probe: "planBrief",
    gaps: ["no draft of a brief from a model", "the brief as context of a request is tested in aiBrief.test.tsx, not here"],
  }),
  row("13", PROBED, "/p/:id/plan audience and scenario forms (Edycja)", "audience and scenario added to the project brief", "both listed and restored after remount from IndexedDB", {
    probe: "planAudienceScenario",
    gaps: ["links from requirements to scenarios are in the plan but not probed here", "an assumption is not marked as one"],
  }),
  row("14", PROBED, "/p/:id/plan, screens and transitions", "frame made for each screen; transition between two screens stored in the brief", "each screen links to its frame in Design", {
    probe: "productMap",
    gaps: ["a list of screens and transitions, not a map with nodes and lines", "screens can not be put in another order"],
  }),
  row("15", PROBED, "/p/:id/plan, list of screens and states", "frame of a missing state made next to its screen", "coverage is counted again", {
    probe: "screenInventory",
    gaps: ["no search in the list of screens", "a screen with an id used twice is not probed"],
  }),
  row("16", PROBED, "/p/:id/plan requirements + screens", "acceptance cleared → issue; repair frame link → missing frame cleared", "issue list reports EMPTY_ACCEPTANCE / MISSING_FRAME", {
    probe: "planTraceability",
    gaps: ["the priority is set when a requirement is added and can not be changed later", "evidence is a frame, never another file"],
  }),
  row("17", PROBED, "/p/:id/plan decisions", "decision recorded, previous superseded, review markers set", "accepted decision row visible", {
    probe: "planDecisions",
    gaps: ["decisions in a request of the assistant are tested in aiDecisions.test.tsx, not here"],
  }),
  row("18", PROBED, "/p/:id/design/:pageId", "frame created via Frame tool + Enter on canvas (revision 1→2), selected, undo removes it at revision 3", "tree shows Frame 1, inspector shows Selected Frame 1 (frame), undo restores empty page", {
    probe: "canvasFrame",
    gaps: ["pan and zoom, a reload and the save status are not probed here"],
  }),
  row("19", PROBED, "/p/:id/design/:pageId layer tree + inspector", "node renamed, reordered forward with Alt+ArrowUp, locked", "tree row updates name, order and locked flag; document order and locked flag change", {
    probe: "layerTree",
    gaps: ["grouping and hiding are in the list of layers (hiding: layerTreeActions.test.tsx), not probed here", "the selection on the canvas and undo after a lock are not probed here"],
  }),
  row("20", PROBED, "/p/:id/design/:pageId inspector Auto layout", "layout none → row with gap 16; OVERFLOW_HORIZONTAL diagnostic recomputed; undo restores none", "auto layout stored on node, diagnostics list shows overflow, undo reverts layout", {
    probe: "autoLayout",
    gaps: ["padding, alignment and fixed, fill and hug are in the inspector, not probed here", "positions of the children come from the engine, which does not run here"],
  }),
  row("21", PROBED, "/p/:id/design/:pageId keys 2/3/4", "none: base revision must not move", "preview width 390/768/1440 pressed", {
    probe: "responsiveLab",
    readOnly: true,
    gaps: ["this view lists no layer that overflows; Review does (53)", "a width that the project has no rules for is not probed"],
  }),
  row("22", PROBED, "/p/:id/design/:pageId text inspector", "text content, font size and paragraph direction edited in inspector", "document text/surface updated, revision advances, pinned font shown", {
    probe: "textInspector",
    gaps: ["font, weight, alignment and line height are in the inspector but not probed here", "only the fonts that come with the app", "token reference binding and export/reload persistence not probed"],
  }),
  row("23", PROBED, "/p/:id/design/:pageId shape tool + vector inspector", "rect created via Prostokąt (R) + Enter and resized; seeded Bezier curve split via VectorInspector and undone", "Prostokąt 1 geometry updated in document; curve c1 splits into c1-a/c1-b and undo restores c1", {
    probe: "vectorShape",
    gaps: ["pen, snapping and other shapes are tested in drawing.real.browser.test.ts, not here", "fill/stroke and geometry round-trip across export not probed"],
  }),
  row("24", PROBED, "/p/:id/design/:pageId component instance inspector", "instance boolean/text overrides applied via SetOverride; label override reset to default", "node overrides and resolveInstance property values update; reset restores default while keeping other overrides", {
    probe: "componentInstance",
    gaps: ["a detached instance is tested in components.test.tsx, a changed source in dsMasterPadding.ui.test.tsx, not here", "an instance without its source is not probed"],
  }),
  row("25", PROBED, "/p/:id/design/:pageId, Project → Assets", "asset placed as a second layer and stored", "both layers use the same asset; the search narrows the list", {
    probe: "assetBrowser",
    gaps: ["an imported file has no license, so there is none to show; only files of examples have one", "a missing file is not probed here"],
  }),
  row("26", PROBED, "/p/:id/design/:pageId, prototype part of the inspector", "link from a button to another screen stored in the page", "Play follows the link and Back returns", {
    probe: "prototypeConnections",
    gaps: ["overlays, change of a variant and a deleted target are tested in prototypeInspector.test.tsx and playPrototype.test.tsx, not here", "no warning about a loop of links"],
  }),
  row("27", PROBED, "/p/:id/play from the stored start screen", "none stored: a link moves to the next screen, Restart goes back to the start", "the engine is asked for the next screen; the stored project is the same", {
    probe: "presentPrototype",
    readOnly: true,
    gaps: ["full screen and a screen taller than the window are tested only in a browser (play.real.browser.test.ts)"],
  }),
  row("28", PROBED, "/p/:id/design/:pageId HistoryDialog", "checkpoint named; revision 1 restored as new revision 3 preserving history [1, 2]", "revision comparison shows diff summary; named point listed; restore removes Frame 1 and advances revision", {
    probe: "versionHistory",
    gaps: ["a newer version from another window and a history that can not be read are not probed here", "undo of a restore is not probed here"],
  }),
  row("29", PROBED, "/p/:id/design/:pageId CommandPalette", "Ctrl+K/Polecenia searches ctrl+z and runs Undo (revision 2 → 3)", "palette closes, focus returns to Polecenia, Frame 1 removed; unavailable command shows reason", {
    probe: "commandPalette",
    gaps: ["shortcuts that collide are not probed here", "the way through all main commands with the keyboard alone is not probed here"],
  }),
  row("30", PROBED, "assistant beside the canvas (/p/:id/design/:pageId)", "command sent with the chosen scope; the accepted proposal applied as one change", "the document changes only after the acceptance", {
    probe: "agentWorkspace",
    gaps: ["a command can not be saved as a draft", "the limit of tokens is tested in aiBudget.test.tsx, not here", "a fake model answers; the quality of a real model is not judged"],
  }),
  row("31", PROBED, "/p/:id/review, what the model gets", "a layer hidden between two requests for the same screen", "the hidden layer is nowhere in the second request", {
    probe: "contextComposer",
    gaps: ["the boxes of the layers in Review change only the request that is shown there; a proposal still sends the chosen screen without its hidden and private layers", "tokens and decisions can be left out only as a whole", "size of the request and its destination are tested in aiContextSources.test.tsx, not here"],
  }),
  row("32", PROBED, "assistant beside the canvas, a running task", "run written to the memory of the browser, then cancelled", "the end is named; the document is unchanged", {
    probe: "taskRun",
    gaps: ["the answer arrives whole, not piece by piece", "no list of tool calls: the model only proposes"],
  }),
  row("33", PROBED, "proposal of the assistant, before and after", "width changed after the comparison", "a picture before and after; the changed layer is named", {
    probe: "visualDiff",
    gaps: ["pictures come from a stand-in here; the real engine draws them in aiRenderDiff.wasm.test.ts", "the list of changes has no filter"],
  }),
  row("34", PROBED, "/p/:id/review proposals", "dependent op blocked after rejecting prerequisite; op 1 accepted (rev 1 → 2) and undone (rev 2 → 3)", "proposal ops show rejected/blocked/accepted/pending statuses; frame-1 paint changes and reverts", {
    probe: "proposalReview",
    gaps: ["a fake model answers; the way to a real server is tested with a stand-in server, never with a real model", "a whole proposal at once is probed as S08"],
  }),
  row("35", PROBED, "/p/:id/review, model and consent", "a proposal writes nothing until an operation is approved; consent for the context given and taken back", "the approved operation is stored; the consent says that it was taken back", {
    probe: "agentPermissions",
    gaps: ["permissions stand in three places (context, tools of servers, agents of the command line), not in one view of the project", "no permission for export and none that a person can set to end at a time"],
  }),
  row("36", PROBED, "assistant beside the canvas, cost of a task", "use reported by the server stored with the run", "cost from the entered prices; an unknown cost is said as unknown (aiTaskCost.test.tsx)", {
    probe: "runCosts",
    gaps: ["no list of past runs with their cost and no filter"],
  }),
  row("37", PROBED, "assistant beside the canvas, after a failure", "retry sent the same command; its answer applied once", "the error in words; the document is unchanged until the acceptance", {
    probe: "errorRecovery",
    gaps: ["switching to another model after a failure is not probed", "only one kind of failure is probed here; the others are in aiRetry.test.tsx and aiResume.test.tsx"],
  }),
  row("38", PROBED, "/p/:id/explore", "three directions made beside the project; one applied and stored", "the project stays as it was until the choice", {
    probe: "explorationBoard",
    gaps: ["directions are gone after the page is closed", "a fake model answers"],
    actionIds: ["explore-select-direction"],
  }),
  row("39", PROBED, "/p/:id/explore, several tasks at once", "two tasks with one shared budget sent, their changes stored as one", "the budget is settled with the reported use", {
    probe: "newExploration",
    gaps: ["fixed requirements and tokens can not be chosen; the brief as a whole is checked (exploreTasks.test.tsx)"],
  }),
  row("40", PROBED, "/p/:id/explore, comparison", "a direction picked from the comparison and stored", "what differs is named for each direction", {
    probe: "compareDirections",
    gaps: ["no notes on the differences", "screens are compared by their layers, not by the same requirement", "navigation and links between screens are not compared"],
    actionIds: ["explore-side-by-side-compare"],
  }),
  row("41", PROBED, "/p/:id/explore, merge of directions", "changes of two directions merged as one change and stored", "exactly the chosen changes are in the document", {
    probe: "branchMerge",
    gaps: ["a collision of tokens is not probed"],
  }),
  row("42", PROBED, "/p/:id/explore, card of a direction", "one direction discarded, another approved and stored", "summary and the aim of the direction on its card", {
    probe: "explorationDetails",
    gaps: ["no reasons for and against", "a discarded direction stays only until the page is closed; there is no archive", "the choice is not written to the decisions of the plan"],
  }),
  row("43", PROBED, "/p/:id/design/:pageId Library → Overview", "artwork theme light → dark; DTCG subset exported", "catalog counts, token usage details, DTCG JSON + warnings", {
    probe: "libraryOverview",
    gaps: ["opening a component from the overview is not probed here", "import of tokens is tested in dsTokens.ui.test.tsx, not here"],
  }),
  row("44", PROBED, "/p/:id/design/:pageId Library → Colors", "surface.card Light hex #ffffff → #112233", "contrast preview shown; bound node propagated while local override preserved", {
    probe: "colorTokens",
    gaps: ["a value missing in one theme and the drawn color are not probed here", "undo is tested in dsTokens.ui.test.tsx, not here"],
  }),
  row("45", PROBED, "Library → Typography", "size of a text style stored", "the bound text keeps its words and its style", {
    probe: "typographyTokens",
    gaps: ["a missing font and the drawn text are tested in tokens.test.tsx and typography.wasm.test.ts, not here"],
  }),
  row("46", PROBED, "Library → Spacing and radius", "space stored; a negative value refused", "the layout stays bound to the token", {
    probe: "spacingTokens",
    gaps: ["the drawn layout after the change is not measured here", "undo of the change is not probed"],
  }),
  row("47", PROBED, "/p/:id/design/:pageId Library → Components", "search filtered; ActionButton instance inserted", "instance list count 1 → 2 with component_ref=comp-btn; inspector usage updated", {
    probe: "componentLibrary",
    gaps: ["editing of the source is tested in dsMasterPadding.ui.test.tsx, not here", "the library is a part of the project, so no library without access exists"],
  }),
  row("48", PROBED, "/p/:id/design/:pageId ComponentMatrixSection", "missing variant combinations auto-filled (2 → 4); instance tone switched preserving override", "matrix shows 4 supported combinations; override \"Continue\" preserved", {
    probe: "componentVariants",
    gaps: ["adding and removing an axis is tested in dsRemovedField.ui.test.tsx, not here", "the same combination twice is not probed"],
  }),
  row("49", PROBED, "Library → overview, colors without a token", "one token made and linked to all layers of a color in one step", "the number of colors without a token leads to the layers", {
    probe: "tokenAudit",
    gaps: ["no exception with a reason for a color that should stay", "only fill colors are listed; sizes and spaces typed by hand are not"],
  }),
  row("50", PROBED, "/p/:id/review, quality audit", "none stored: the report is made for one revision", "the report says that it is out of date after a change; a new one names the new revision", {
    probe: "qualityOverview",
    readOnly: true,
    gaps: ["findings are filtered by their weight, not grouped under it", "a cancelled audit is not probed"],
  }),
  row("51", PROBED, "/p/:id/review, findings about contrast", "text on a picture marked as checked by a person; stored with the layer", "the pair of colors with its ratio", {
    probe: "accessibilityReview",
    gaps: ["size of targets is tested in auditRules.real.browser.test.ts, not here", "the check of names and reading order is not a full accessibility review"],
  }),
  row("52", PROBED, "/p/:id/plan, states of screens", "exception for a state stored with its reason", "an exception never counts as coverage", {
    probe: "coverageMatrix",
    gaps: ["a state is recognised by the name or the text of a layer"],
  }),
  row("53", UNPROBED, "/p/:id/review, findings at a width", "none", "none", {
    note: "Needs the layout of the engine: auditRules.real.browser.test.ts and stage3AutoFix.browser.test.ts run it in Chromium. The widths are those the document has, a person can not choose others for the check.",
  }),
  row("54", PROBED, "/p/:id/review, findings and repairs", "safe repair of a finding applied and stored", "the audit runs again; what needs a person stays open", {
    probe: "reviewFindings",
    gaps: ["no gate: nothing says that the project may be handed over", "no exception with a reason for a finding, only the mark of a manual check"],
  }),
  row("55", PROBED, "Settings → Connections, list of connections", "a server added and tested, then turned off; both stored", "state none → connected → off", {
    probe: "connectionCenter",
    gaps: ["connections of cloud services do not exist"],
    actionIds: ["review-cloud-provider-configure", "review-mcp-manage"],
  }),
  row("56", PROBED, "/settings/connections local model form", "local profile stored and GET /v1/capabilities asked (stand-in network)", "capabilities rendered (model, text, tools, context tokens, image block)", {
    probe: "providerSettings",
    gaps: ["models of cloud services are turned off; only a server on this computer works", "the limit of an account is not read from the server", "a wrong key and the removal of a profile are probed as S09"],
  }),
  row("57", UNPROBED, "command line: layouthero mcp; Settings → Connections names its commands", "none", "none", {
    actionIds: ["review-mcp-manage"],
    note: "The server runs outside the browser: mcp-serve.test.ts, mcp-http.test.ts and approvals.test.ts in packages/cli use it as an outside client. The app shows the commands, not whether the server runs.",
  }),
  row("58", PROBED, "Settings → Connections → tool servers", "server added, its tool list stored, one call allowed once", "a tool is called only after the consent", {
    probe: "mcpClient",
    gaps: ["servers that are programs need the command line; a browser can not start them", "a server that asks for a sign-in in the browser is not supported"],
  }),
  row("59", PROBED, "/settings/connections connection log", "none stored: one failed and one good test listed, then cleared", "sanitized error entry without raw body leakage; empty state after clear", {
    probe: "connectionLogs",
    readOnly: true,
    gaps: ["the log is empty again after a reload", "calls of tools are not in this log and no entry names a revision", "permissions of tools are with their server (S10), without a search"],
  }),
  row("60", PROBED, "/p/:id/review, extensions", "sample extension installed with permissions, limited and uninstalled for the project", "a withdrawn version has no permission", {
    probe: "extensionPermissions",
    gaps: ["only the extension that comes with the app; no other can be added", "no bridge between the browser and programs of this computer"],
  }),
  row("61", PROBED, "/p/:id/deliver, report for the next person", "report of the exact revision downloaded", "open findings with their layers", {
    probe: "handoffPackage",
    gaps: ["frames for the package can not be chosen", "an older revision can not be chosen", "decisions of the plan are not in the report", "the package may be downloaded with open errors; the report says so"],
  }),
  row("62", PROBED, "/p/:id/deliver, code of a layer", "CSS of a layer copied", "the same text is in the exported file", {
    probe: "inspectCode",
    gaps: ["no link from a component to its code here (see 63)", "sizes and tokens of a layer are read in the CSS, not in a list"],
  }),
  row("63", PROBED, "Library → versions and code", "comparison of the library with a pasted code contract stored", "what the code lacks, with the instances that use it", {
    probe: "componentMapping",
    gaps: ["the contract is a file or a pasted text; only the command line reads a repository (code.test.ts)", "path and export name in the repository are not kept"],
  }),
  row("64", PROBED, "/p/:id/deliver", "file downloaded, made again after a change and downloaded again", "the second file has the new color", {
    probe: "exportDiagnostics",
    gaps: ["other files (React, Tailwind, PDF, areas) are tested in deliverCode, deliverPdf and deliverExportAreas.test.tsx, not here", "losses are named after the files are made, not before"],
  }),
  row("65", UNPROBED, "command line: layouthero code check, propose and apply", "none", "none", {
    note: "Only outside the browser: code.test.ts in packages/cli shows the diff and writes an approved change on a new local branch. No push, no pull request, no state of tests. See MISSING-VIEWS.md.",
  }),
];

/** Additional supported surfaces (SCREENS.md "Additional production surfaces"). Keys S01.. follow table order. */
export const SURFACE_DECLARATIONS: readonly RouteDeclaration[] = [
  row("S01", PROBED, "/settings/preferences", "theme/density preference persisted", "preferences status text", {
    probe: "preferences",
    gaps: ["the profile of shortcuts and the reset are not probed here"],
  }),
  row("S02", PROBED, "blank Design canvas at /p/:id/design/:pageId", "keyboard f+Enter and r+Enter insert Frame 1 and Prostokąt 1 (rev 1 → 3)", "layer tree shows Frame 1 and Prostokąt 1 from initial empty page", {
    probe: "blankCanvasQuickInsert",
    gaps: ["there is no dialog for a quick insert, only the tools and Enter", "drawing with the pointer and a reload are not probed here"],
  }),
  row("S03", PROBED, "/projects, recovery export of a project", "file with the project and its document downloaded", "name of the file", {
    probe: "storageRecovery",
    gaps: ["a full disk and a broken copy are tested in storage.test.ts and recoveryPrompt.test.tsx, not here"],
  }),
  row("S04", PROBED, "/projects delete dialog", "project removed only after confirm; cancel keeps it", "card disappears", {
    probe: "deleteConfirm",
    gaps: ["the archive and the trash are tested in projectsLibrary.test.tsx, not here"],
  }),
  row("S05", PROBED, "section multi-select & MultiSelectionInspector", "Frame A + Frame B width updated 200 → 260 in one command", "mixed X placeholder (Różne) shown; both frames updated", {
    probe: "multiSelectInspector",
    gaps: ["hidden layers, a drop in a wrong place and Escape during a drag are not probed here", "the probe selects with the button of a section; a click with Shift needs a browser"],
  }),
  row("S06", PROBED, "Inspector token binding controls", "typography token detached keeping characters; alias fill token bound and unbound", "alias trail tok-accent → tok-palette shown; characters preserved on detach", {
    probe: "tokenBindingOverrides",
    gaps: ["different colors in several layers and a wrong color are not probed here"],
  }),
  row("S07", PROBED, "/p/:id/design/:pageId, Project → Import", "a broken file and Cancel write nothing; a good file is stored after the confirmation", "what is wrong with the file, in words", {
    probe: "importWizard",
    gaps: ["the reason why a drawing comes in as one picture is shown but not probed here"],
  }),
  row("S08", PROBED, "proposal & consent panels in /p/:id/review", "proposal rejected; approval of an outdated one blocked; a new one applied as one revision; consent taken back", "draft/rejected statuses, stale error Nie zatwierdzono, and CONSENT_REVOKED observed", {
    probe: "proposalLifecycle",
    gaps: ["no waiting line: a request runs or it does not", "the answer arrives whole, not piece by piece"],
  }),
  row("S09", PROBED, "Settings → Connections → model on this computer", "failed test stored, then a good one; profile removed", "state failed → connected → none", {
    probe: "providerDiagnostics",
    gaps: ["models of cloud services are turned off; only a server on this computer works", "an expired key can not be told from a wrong one"],
  }),
  row("S10", PROBED, "Settings → Connections → tool servers, permission of a tool", "refusal, permission and removal stored", "a refused tool is not called", {
    probe: "mcpTrust",
    gaps: ["time limit of a call and changed tools are tested in mcpServers.test.tsx, not here"],
  }),
  row("S11", PROBED, "/p/:id/deliver", "file downloaded, made again after a change and downloaded again", "the second file has the new color", {
    probe: "exportDiagnostics",
    gaps: ["progress and cancel are tested in deliverExportProgress.test.tsx, not here", "an export that fails is not probed here"],
  }),
  row("S12", PROBED, "HelpDrawer", "hints of the first start turned on again and stored", "shortcut groups and onboarding restore", {
    probe: "helpDrawer",
    gaps: ["the hints of the first start are tested in OnboardingHints.test.tsx, not here"],
  }),
  row("S13", UNPROBED, "the page of an optional area (extension/addOn.ts)", "none", "none", {
    note: "Accounts, teams and comments are not part of the editor. A build that has such an area tests it there, and this matrix does not start it.",
  }),
  row("S14", PROBED, "/p/:id/explore, conflict of a merge", "two colliding changes; one chosen, merged and stored", "merge blocked until the decision", {
    probe: "branchConflict",
    gaps: ["a document changed in the meantime is tested in exploreDirections.test.tsx, not here"],
  }),
  row("S15", PROBED, "/p/:id/review, extensions", "permission taken back, extension uninstalled", "a withdrawn version has no permission", {
    probe: "extensionPermissions",
    gaps: ["an extension for another version of the app is tested in extensions.test.tsx, not here", "a new version that asks for more can not be shown: there is one extension"],
  }),
  row("S16", NONE, NO_UI, "none", "none", { note: "There is no app for a computer in this repository; it is M7." }),
  row("S17", UNPROBED, "all stages at 320, 390 and 768 px", "none", "none", {
    note: "Layout of a narrow window needs a browser: screens.browser.test.ts walks all stages at these widths, routeStates.browser.test.ts without a network. Fingers and a real tablet are not tested. An app for phones is M8.",
  }),
];

/**
 * Routes that exist in the app but have no row in SCREENS.md (the doc is not edited by feature batches).
 * Ids use the "E" prefix so they never collide with "01".."65" or "S01".."S17".
 */
export const EXTRA_DECLARATIONS: readonly RouteDeclaration[] = [
  row("E02", PROBED, "/p/:id/design/:pageId, inspector of an instance (Layers inside)", "fill of the instance's box set to #0AA040 as box.surface.fills", "the override is stored on the instance; the component keeps its own fill", {
    probe: "instanceLook",
    gaps: ["the full walkthrough (shadow, style, picture, nested, lock, Play, export) is instanceLook.real.browser.test.ts, not here"],
  }),
  row("E01", PROBED, "/p/:id/play?frame=… (prototype preview, opened from a linked frame)", "none stored (read-only): following a brief transition changes the shown frame, Back restores the previous one", "frame name/image id of the target frame, then of the start frame again; Escape returns to the page it was opened from", {
    probe: "prototypePlay",
    readOnly: true,
    gaps: ["links on the canvas are probed as 26 and 27, overlays and dissolves are tested in playOverlay.test.tsx and playState.test.tsx"],
    note: "The same screen as 27; this row follows the transitions of the plan, 27 the links drawn on the canvas.",
  }),
];

export function renderMatrixMarkdown(
  titles: ReadonlyMap<string, string>,
  declarations: readonly RouteDeclaration[],
  results: readonly RouteResult[],
): string {
  const byId = new Map(results.map((entry) => [entry.id, entry]));
  const lines = [
    "| ID | Widok | Ścieżka wejścia | Zmiana danych | Wyjście | Status | Powód / luki |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const declaration of declarations) {
    const result = byId.get(declaration.id);
    const gaps = declaration.gaps.length ? ` Luki: ${declaration.gaps.join("; ")}.` : "";
    const note = declaration.note ? ` ${declaration.note}` : "";
    const cell = (value: string) => value.replace(/\|/g, "/");
    lines.push(
      `| ${declaration.id} | ${cell(titles.get(declaration.id) ?? "")} | ${cell(declaration.entry)} | ${cell(declaration.dataChange)} | ${cell(declaration.output)} | ${result?.status ?? "?"} | ${cell((result?.reason ?? "") + gaps + note)} |`,
    );
  }
  return lines.join("\n");
}

// --- the written matrix ---------------------------------------------------------

export interface MatrixSection {
  summary: MatrixSummary;
  rows: (RouteDeclaration & { result?: RouteResult })[];
}

/** docs/production-plan/evidence/GO14/route-matrix.json. */
export interface MatrixFile {
  schema: string;
  /** Commit whose declarations and probes the file was written from. */
  revision: string;
  /** SHA-256 of those declarations and probes, so that a shallow checkout can tell a stale file too. */
  sources: string;
  routes: MatrixSection;
  surfaces: MatrixSection;
  extras: MatrixSection;
}

const SECTIONS = ["routes", "surfaces", "extras"] as const;

/** Random ids in observed words (projects, names of recovery files) are no drift. */
const withoutIds = (value: unknown) =>
  JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>");

/**
 * What is wrong with a written matrix, compared with the one made now. Empty means that it may be quoted.
 * `sourcesAt` hashes the declarations and probes of a commit; null when the commit is not in this checkout.
 */
export function matrixProblems(
  written: MatrixFile,
  now: Omit<MatrixFile, "revision">,
  sourcesAt: (revision: string) => string | null,
): string[] {
  const problems: string[] = [];
  if (written.schema !== now.schema) problems.push(`schema ${written.schema} instead of ${now.schema}`);
  if (written.sources !== now.sources) problems.push("stale: the declarations or probes changed after it was written");
  if (!/^\d+\.\d+\.\d+$/.test(written.revision)) problems.push(`revision "${written.revision}" is not a version`);
  else {
    const named = sourcesAt(written.revision);
    if (named !== null && named !== now.sources) problems.push(`stale: revision ${written.revision} has other declarations or probes`);
  }
  for (const name of SECTIONS) {
    const { summary, rows } = written[name];
    const counted = summarizeResults(rows.flatMap((entry) => (entry.result ? [entry.result] : [])));
    for (const key of Object.keys(counted) as (keyof MatrixSummary)[]) {
      if (summary[key] !== counted[key]) problems.push(`${name}: ${key} says ${summary[key]}, the rows give ${counted[key]}`);
    }
    for (const entry of rows) {
      const { status, observation } = entry.result ?? {};
      if (!status) problems.push(`${entry.id}: no result`);
      if ((status === "pass" || status === "partial") && !entry.readOnly && !observation?.effects?.length) {
        problems.push(`${entry.id}: ${status} without a stored effect`);
      }
    }
    const current = new Map(now[name].rows.map((entry) => [entry.id, withoutIds(entry)]));
    if (withoutIds(rows.map((entry) => entry.id)) !== withoutIds([...current.keys()])) problems.push(`${name}: other rows than declared`);
    for (const entry of rows) {
      if (current.has(entry.id) && current.get(entry.id) !== withoutIds(entry)) problems.push(`${entry.id}: differs from what the probes find now`);
    }
  }
  return problems;
}
