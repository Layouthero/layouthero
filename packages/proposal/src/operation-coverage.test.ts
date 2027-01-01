// Operation coverage: every kind the AI06 validation accepts (and therefore the AI system prompt,
// MCP `apply`, Review, Design dock and Explore can send) must preview AND apply through the real
// DocumentStore command path, as one revision, undoable, with preview == applied document.
import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  canonicalJson,
  createOwnerActor,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseId,
  type Component,
  type Document,
  type Node,
  type Operation,
  type ProjectFont,
} from "@layouthero/core";
import type { TaskContext } from "@layouthero/task-composer";
import {
  OPERATION_COMMAND_LIST,
  OPERATION_COMMAND_SCHEMA_VERSION,
  ProposalEngine,
  buildProposalDependencyGraph,
  collectExistingIds,
  evaluateProposalSelection,
  normalizeOperations,
  staleOverlaps,
  validateOperationBatch,
  type OperationKind,
} from "./index";

const ctx = { intent: "coverage", scope: { kind: "document" } } as unknown as TaskContext;
const id = parseId;

function node(nodeId: string, kind: Node["kind"], parent: string | null = null, extra: Partial<Node> = {}): Node {
  return {
    id: id(nodeId), kind, name: nodeId, parent_id: parent ? id(parent) : null, children: [], visible: true,
    locked: false, geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function component(compId: string, rootId: string, labelId: string): Component {
  const root = node(rootId, "frame", null, { children: [id(labelId)], token_bindings: { fill: id("tok-primary") } });
  const label = node(labelId, "text", rootId, {
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    text: { characters: "Continue", font_size: 14, font_id: PINNED_FONT_ID },
  });
  return {
    id: id(compId), name: compId, group: "Actions", root_node_id: id(rootId), nodes: [root, label],
    overrides_whitelist: [`${labelId}.text.characters`, "paint", "token_bindings.fill"],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      { combination: { tone: "secondary", state: "default" }, properties: { "token_bindings.fill": { token_id: "tok-secondary" } } },
    ],
  };
}

function font(byte: string, family: string): ProjectFont {
  return { sha256: byte.repeat(32), family, name: "box.ttf", weight: 400, license: "not stated", source: { kind: "file" } };
}

/** A set of one made-up icon per name: a line, another line. */
const icons = lucideSet({
  set: "lucide", version: "1", license: "ISC", grid: 24, line: 2, tags: [], derived: { license: "ISC AND MIT", names: [] },
  icons: { rise: ["M2 22L22 2", []], fall: ["M2 2L22 22", []] },
});
const drawingOf = (name: string) => {
  const made = iconDrawingOf(icons, name);
  if (typeof made === "string") throw new Error(made);
  return made;
};

function makeDoc(): Document {
  const mark = iconLayer({ drawing: drawingOf("rise"), x: 0, y: 200, size: 24, id: id("mark-1"), parent_id: null });
  const frame = node("frame-1", "frame", null, {
    children: [id("rect-1")], token_bindings: { fill: id("tok-primary") },
    layout: { kind: "row", gap: 8, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" },
    width_overrides: [{ range_ids: [id("bp-mobile")], set: { visible: true } }],
  });
  const rect = node("rect-1", "rect", "frame-1", { surface: { strokes: [{ id: "stroke-1", visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }] } });
  const locked = node("locked-1", "rect", null, { locked: true });
  const inst = node("inst-1", "instance", null, {
    paint: { kind: "none" }, component_ref: id("comp-btn"), overrides: { "btn-label.text.characters": "Save" },
  });
  const color = (name: string, tokId: string, r: number) => ({
    id: id(tokId), name, kind: { kind: "color" as const }, value: { r, g: 10, b: 10, a: 255 }, alias: null,
  });
  return {
    manifest: {
      format_version: 1, document_id: id("doc-cov"), project_id: id("proj-cov"), title: "Coverage",
      created_at: "0", updated_at: "0",
      pages: [{
        id: id("page-1"), name: "Main", nodes: [frame, rect, locked, inst, mark],
        ordered_root_ids: [id("frame-1"), id("locked-1"), id("inst-1"), id("mark-1")],
      }],
      active_branch: null, revision: 1, artwork_theme: "light",
      breakpoints: [{ id: id("bp-mobile"), name: "Mobile", min_width: 0, max_width: 600 }],
    },
    token_collections: [{ id: id("col-1"), name: "Brand" }, { id: id("col-2"), name: "Sizes", modes: [{ id: "s", name: "S" }, { id: "l", name: "L" }] }],
    styles: [{ id: id("style-1"), name: "Panel", kind: "appearance", fills: [] }, { id: id("style-2"), name: "Lift", kind: "effects", shadows: [] }],
    tokens: [color("brand.primary", "tok-primary", 88), color("brand.secondary", "tok-secondary", 226), color("brand.spare", "tok-spare", 5)],
    components: [component("comp-btn", "btn-root", "btn-label"), component("comp-spare", "spare-root", "spare-label"), component("comp-third", "third-root", "third-label")],
    component_sets: [{ id: id("set-1"), name: "Cards", axes: [{ name: "size", values: ["small"] }], members: [{ component_id: id("comp-third"), values: ["small"] }] }],
    fonts: [font("aa", "Box Sans")],
  };
}

const SOLID = { kind: "solid" as const, r: 9, g: 99, b: 199, a: 255 };

/** One batch per advertised kind. Keyed by OperationKind: adding a kind without a case fails tsc. */
const CASES: Record<OperationKind, Operation[]> = {
  CreatePage: [{ kind: "CreatePage", id: id("page-2"), name: "Landing" }],
  RenamePage: [{ kind: "RenamePage", id: id("page-1"), name: "Home" }],
  SetPageCanvas: [{ kind: "SetPageCanvas", id: id("page-1"), color: { r: 30, g: 31, b: 36, a: 255 } }],
  SetFallbackFonts: [{ kind: "SetFallbackFonts", emoji: true }],
  SetAnimatedPictures: [{ kind: "SetAnimatedPictures", add: ["a".repeat(64)] }],
  DuplicatePage: [{ kind: "DuplicatePage", id: id("page-1"), new_id: id("page-2"), name: "Main copy" }],
  MoveNodeToPage: [
    { kind: "CreatePage", id: id("page-2"), name: "Landing" },
    { kind: "MoveNodeToPage", id: id("rect-1"), page_id: id("page-2"), drawn: [{ id: id("rect-1"), x: 8, y: 8, width: 120, height: 40 }] },
  ],
  AddGuide: [{ kind: "AddGuide", page_id: id("page-1"), guide: { id: id("g"), axis: "x", position: 40 } }],
  UpdateGuide: [
    { kind: "AddGuide", page_id: id("page-1"), guide: { id: id("g"), axis: "y", position: 8 } },
    { kind: "UpdateGuide", page_id: id("page-1"), id: id("g"), position: 16, locked: true, color: { r: 9, g: 99, b: 199, a: 255 } },
  ],
  RemoveGuide: [
    { kind: "AddGuide", page_id: id("page-1"), guide: { id: id("g"), axis: "x", position: 40 } },
    { kind: "AddGuide", page_id: id("page-1"), guide: { id: id("stays"), axis: "y", position: 8 } },
    { kind: "RemoveGuide", page_id: id("page-1"), id: id("g") },
  ],
  CreateNode: [{ kind: "CreateNode", node: node("rect-new", "rect") }],
  UpdateNode: [{ kind: "UpdateNode", id: id("rect-1"), patch: { name: "Renamed", visible: false } }],
  FormatText: [{ kind: "FormatText", id: id("btn-label"), start: 0, end: 4, format: { font_weight: 700, color: { r: 9, g: 99, b: 199, a: 255 } } }],
  SetTextRuns: [{ kind: "SetTextRuns", id: id("btn-label"), runs: [{ start: 0, end: 8, underline: true }] }],
  FormatList: [{ kind: "FormatList", id: id("btn-label"), from: 0, to: 1, list: { kind: "number", start: 3 } }],
  MoveNode: [{ kind: "MoveNode", id: id("rect-1"), parent_id: null }],
  DeleteNode: [{ kind: "DeleteNode", id: id("rect-1") }],
  SetLayout: [{ kind: "SetLayout", id: id("frame-1"), layout: { kind: "column", gap: 8, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" } }],
  SetPlacement: [{ kind: "SetPlacement", id: id("rect-1"), placement: { x: { kind: "end", offset: 8 }, y: { kind: "stretch", start: 4, end: 4 } } }],
  SetGridSpan: [{ kind: "SetGridSpan", id: id("rect-1"), grid_span: { columns: 2 } }],
  SetGridCell: [{ kind: "SetGridCell", id: id("rect-1"), grid_cell: { column: 2, row: 1, justify: "end" } }],
  SetLayoutItem: [{ kind: "SetLayoutItem", id: id("rect-1"), set: { align_self: "end", margin: { left: 8 }, keeps_space: true } }],
  DefineBreakpoint: [{ kind: "DefineBreakpoint", breakpoint: { id: id("bp-tablet"), name: "Tablet", min_width: 600, max_width: 1024 } }],
  SetWidthOverride: [{ kind: "SetWidthOverride", id: id("rect-1"), range_ids: [id("bp-mobile")], set: { visible: false, size: { width: 40 } } }],
  ClearWidthOverride: [{ kind: "ClearWidthOverride", id: id("frame-1"), range_ids: [id("bp-mobile")], properties: ["visible"] }],
  SetStyle: [{ kind: "SetStyle", id: id("rect-1"), paint: SOLID }],
  CreateToken: [{ kind: "CreateToken", token: { id: id("tok-new"), name: "ai.new", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: null } }],
  UpdateToken: [{ kind: "UpdateToken", id: id("tok-primary"), patch: { value: { r: 7, g: 7, b: 7, a: 255 } } }],
  DeleteToken: [{ kind: "DeleteToken", id: id("tok-spare") }],
  CreateTokenCollection: [{ kind: "CreateTokenCollection", collection: { id: id("col-new"), name: "Spacing" } }],
  UpdateTokenCollection: [{ kind: "UpdateTokenCollection", id: id("col-1"), patch: { name: "Marks" } }],
  DeleteTokenCollection: [{ kind: "DeleteTokenCollection", id: id("col-1") }],
  MoveTokenCollection: [{ kind: "MoveTokenCollection", id: id("col-2"), before: id("col-1") }],
  MoveTokens: [{ kind: "MoveTokens", ids: [id("tok-spare")], before: id("tok-primary") }],
  SetArtworkTheme: [{ kind: "SetArtworkTheme", theme: "dark" }],
  SetLanguage: [{ kind: "SetLanguage", page_id: id("page-1"), language: "pl" }],
  BindToken: [{ kind: "BindToken", node_id: id("rect-1"), property: "fill", token_id: id("tok-secondary") }],
  BindItemToken: [{ kind: "BindItemToken", node_id: id("rect-1"), list: "strokes", item: "stroke-1", property: "color", token_id: id("tok-secondary") }],
  CreateComponent: [{ kind: "CreateComponent", component: component("comp-new", "new-root", "new-label") }],
  UpdateComponent: [{ kind: "UpdateComponent", id: id("comp-spare"), patch: { name: "Spare 2" } }],
  DeleteComponent: [{ kind: "DeleteComponent", id: id("comp-spare") }],
  CreateComponentSet: [{ kind: "CreateComponentSet", set: { id: id("set-new"), name: "Buttons", axes: [{ name: "kind", values: ["plain"] }], members: [{ component_id: id("comp-spare"), values: ["plain"] }] } }],
  UpdateComponentSet: [{ kind: "UpdateComponentSet", id: id("set-1"), patch: { name: "Panels" } }],
  DeleteComponentSet: [{ kind: "DeleteComponentSet", id: id("set-1") }],
  CreateInstance: [{ kind: "CreateInstance", id: id("inst-2"), component_id: id("comp-btn") }],
  SetOverride: [{ kind: "SetOverride", instance_id: id("inst-1"), key: "btn-label.text.characters", value: "Hello" }],
  ResetOverride: [{ kind: "ResetOverride", instance_id: id("inst-1"), key: "btn-label.text.characters" }],
  SetInstanceVariant: [{ kind: "SetInstanceVariant", instance_id: id("inst-1"), variant: { tone: "secondary", state: "default" } }],
  DetachInstance: [{ kind: "DetachInstance", instance_id: id("inst-1") }],
  AddProjectFont: [{ kind: "AddProjectFont", font: font("bb", "Box Two") }],
  RemoveProjectFont: [{ kind: "RemoveProjectFont", sha256: "aa".repeat(32) }],
  SetProjectFontLicense: [{ kind: "SetProjectFontLicense", sha256: "aa".repeat(32), license: "SIL OFL 1.1" }],
  SwapIcon: [{ kind: "SwapIcon", id: id("mark-1"), drawing: drawingOf("fall") }],
  SetIconStyle: [{ kind: "SetIconStyle", id: id("mark-1"), style: { color: { r: 9, g: 99, b: 199, a: 255 }, line_width: 1, label: "Fall" } }],
  CreateStyle: [{ kind: "CreateStyle", style: { id: id("style-new"), name: "Lift", kind: "effects", shadows: [] } }],
  UpdateStyle: [{ kind: "UpdateStyle", id: id("style-1"), patch: { name: "Card" } }],
  DeleteStyle: [{ kind: "DeleteStyle", id: id("style-1") }],
  MoveStyle: [{ kind: "MoveStyle", id: id("style-1"), index: 1 }],
  SetPageModes: [{ kind: "SetPageModes", id: id("page-1"), modes: { "col-2": "l" } }],
};

/** Commit stamp differs by design; everything else must match. */
function content(doc: Document): string {
  const copy = structuredClone(doc);
  copy.manifest.revision = 0;
  copy.manifest.updated_at = "";
  return canonicalJson(copy);
}

function freshStore(): DocumentStore {
  return new DocumentStore({ document: makeDoc(), defaultActor: createOwnerActor("owner-1") });
}

describe("operation coverage: validation == prompt kinds == engine", () => {
  const kinds = OPERATION_COMMAND_LIST[OPERATION_COMMAND_SCHEMA_VERSION];

  it("has a case for every kind AI06 validation accepts", () => {
    expect(Object.keys(CASES).sort()).toEqual([...kinds].sort());
  });

  for (const kind of Object.keys(CASES) as OperationKind[]) {
    it(`${kind}: validates, previews and applies as one undoable revision; preview == applied`, () => {
      const ops = CASES[kind];
      const validated = validateOperationBatch(
        { schema_version: "1", document_id: "doc-cov", commands: ops },
      );
      expect(validated.ok, JSON.stringify(validated.ok ? "" : validated.error.issues)).toBe(true);

      const store = freshStore();
      const base = store.getDocument();
      const engine = new ProposalEngine();
      const preview = engine.previewOperations(base, ops);
      expect(preview.ok, JSON.stringify(preview.ok ? "" : preview.error)).toBe(true);
      if (!preview.ok) return;

      const created = engine.createProposal(base, ops, ctx);
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const applied = engine.applyProposal(store, created.value.id, "owner-1");
      expect(applied.ok, JSON.stringify(applied.ok ? "" : applied.error)).toBe(true);
      expect(store.getRevision()).toBe(base.manifest.revision + 1);
      expect(content(preview.value.document)).toBe(content(store.getDocument()));
      expect(content(store.getDocument())).not.toBe(content(base));

      const undone = engine.undoProposal(store, created.value.id);
      expect(undone.ok, JSON.stringify(undone.ok ? "" : undone.error)).toBe(true);
      expect(content(store.getDocument())).toBe(content(base));
    });
  }
});

describe("preview == apply (token-bound fills, instances, locks)", () => {
  function previewVsApply(ops: Operation[]) {
    const store = freshStore();
    const base = store.getDocument();
    const engine = new ProposalEngine();
    const preview = engine.previewOperations(base, ops);
    const created = engine.createProposal(base, ops, ctx);
    return { store, base, engine, preview, created };
  }

  it("SetStyle on a token-bound fill detaches the binding so the change is visible, in preview and apply", () => {
    const ops: Operation[] = [{ kind: "SetStyle", id: id("frame-1"), paint: SOLID }];
    const { store, base, engine, preview, created } = previewVsApply(ops);
    expect(preview.ok && created.ok).toBe(true);
    if (!preview.ok || !created.ok) return;
    const previewed = preview.value.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "frame-1")!;
    expect(previewed.paint).toEqual(SOLID);
    expect(previewed.token_bindings?.fill).toBeUndefined();
    expect(created.value.operations.map((o) => o.kind)).toEqual(["BindToken", "SetStyle"]);
    expect(engine.applyProposal(store, created.value.id, "owner-1").ok).toBe(true);
    expect(content(preview.value.document)).toBe(content(store.getDocument()));
    expect(content(base)).not.toBe(content(store.getDocument()));
  });

  it("normalisation tracks binds inside the batch and leaves unbound SetStyle alone", () => {
    const base = makeDoc();
    const plain: Operation[] = [{ kind: "SetStyle", id: id("rect-1"), paint: SOLID }];
    expect(normalizeOperations(base, plain)).toEqual(plain);
    const rebound: Operation[] = [
      { kind: "BindToken", node_id: id("rect-1"), property: "fill", token_id: id("tok-primary") },
      { kind: "SetStyle", id: id("rect-1"), paint: SOLID },
    ];
    expect(normalizeOperations(base, rebound).map((o) => o.kind)).toEqual(["BindToken", "BindToken", "SetStyle"]);
  });

  it("instance overrides: token override, variant and reset match between preview and apply", () => {
    const ops: Operation[] = [
      { kind: "SetOverride", instance_id: id("inst-1"), key: "btn-label.text.characters", value: "Pay" },
      { kind: "BindToken", node_id: id("inst-1"), property: "fill", token_id: id("tok-secondary"), override_key: "token_bindings.fill" },
      { kind: "SetInstanceVariant", instance_id: id("inst-1"), variant: { tone: "secondary", state: "default" } },
    ];
    const { store, engine, preview, created } = previewVsApply(ops);
    expect(preview.ok, JSON.stringify(preview.ok ? "" : preview.error)).toBe(true);
    expect(created.ok).toBe(true);
    if (!preview.ok || !created.ok) return;
    expect(engine.applyProposal(store, created.value.id, "owner-1").ok).toBe(true);
    expect(content(preview.value.document)).toBe(content(store.getDocument()));
    const inst = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-1")!;
    expect(inst.overrides["btn-label.text.characters"]).toBe("Pay");
  });

  it("locked layers are rejected by preview and apply alike, leaving the document untouched", () => {
    const lockedOps: Operation[][] = [
      [{ kind: "SetStyle", id: id("locked-1"), paint: SOLID }],
      [{ kind: "UpdateNode", id: id("locked-1"), patch: { name: "x" } }],
      [{ kind: "DeleteNode", id: id("locked-1") }],
      [{ kind: "BindToken", node_id: id("locked-1"), property: "fill", token_id: id("tok-primary") }],
    ];
    for (const ops of lockedOps) {
      const store = freshStore();
      const base = store.getDocument();
      const engine = new ProposalEngine();
      const preview = engine.previewOperations(base, ops);
      expect(preview.ok, ops[0]!.kind).toBe(false);
      const direct = store.applyBatch({ expected_revision: 1, operations: ops });
      expect(direct.ok).toBe(false);
      expect(store.getRevision()).toBe(1);
      expect(content(store.getDocument())).toBe(content(base));
    }
  });
});

describe("UpdateComponent with a new list of layers", () => {
  const without = (confirm?: true): Operation[] => {
    const [root] = component("comp-btn", "btn-root", "btn-label").nodes;
    return [{ kind: "UpdateComponent", id: id("comp-btn"), patch: { nodes: [{ ...root!, children: [] }] }, ...(confirm ? { confirm } : {}) }];
  };

  it("previews what it applies, and says what is in use before it takes it", () => {
    const store = freshStore();
    const engine = new ProposalEngine();
    const refused = engine.previewOperations(store.getDocument(), without());
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).toContain("btn-label.text.characters");
    const ops = without(true);
    expect(validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: ops }).ok).toBe(true);
    const preview = engine.previewOperations(store.getDocument(), ops);
    const created = engine.createProposal(store.getDocument(), ops, ctx);
    if (!preview.ok || !created.ok) throw new Error("refused");
    expect(engine.applyProposal(store, created.value.id, "owner-1").ok).toBe(true);
    expect(content(preview.value.document)).toBe(content(store.getDocument()));
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-1")!.overrides).toEqual({});
  });

  it("rejects a list that is not made of layers, and names a token that is not there", () => {
    for (const nodes of [null, [], "x", [null], [{}], [{ id: "a" }]]) {
      expect(validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [{ kind: "UpdateComponent", id: id("comp-btn"), patch: { nodes } }] }).ok).toBe(false);
    }
    const bad = without(true);
    if (bad[0]!.kind === "UpdateComponent") bad[0].patch.nodes![0]!.token_bindings = { fill: id("nowhere") };
    expect(buildProposalDependencyGraph(bad, collectExistingIds(makeDoc())).ok).toBe(false);
  });
});

describe("sets of variants in a proposal", () => {
  const set = { id: id("set-new"), name: "Buttons", axes: [{ name: "kind", values: ["plain"] }], members: [{ component_id: id("comp-new"), values: ["plain"] }] };
  const operations: Operation[] = [
    { kind: "CreateComponent", component: component("comp-new", "new-root", "new-label") },
    { kind: "CreateComponentSet", set },
    { kind: "UpdateComponentSet", id: id("set-new"), patch: { name: "Keys" } },
  ];

  it("a set needs the components it names, and a change of it needs the set", () => {
    const built = buildProposalDependencyGraph(operations, collectExistingIds(makeDoc()));
    if (!built.ok) throw new Error(built.error.message);
    expect(built.graph.nodes.map((node) => node.depends_on)).toEqual([[], ["cmd-0"], ["cmd-1"]]);
    expect(evaluateProposalSelection(built.graph, operations, ["cmd-1", "cmd-2"]).can_approve).toBe(false);
    expect(buildProposalDependencyGraph([operations[1]!], collectExistingIds(makeDoc())).ok).toBe(false);
  });

  it("refuses members that are not a list of variants, before anything reads them", () => {
    for (const members of [null, 5, "x", [null], [{}], [{ component_id: "comp-new" }]]) {
      for (const command of [{ kind: "CreateComponentSet", set: { ...set, members } }, { kind: "UpdateComponentSet", id: id("set-1"), patch: { members } }]) {
        expect(validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [command] }).ok, JSON.stringify(command)).toBe(false);
      }
    }
    expect(validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [{ kind: "UpdateComponentSet", id: id("set-1"), patch: { name: "Keys" } }] }).ok).toBe(true);
  });

  it("refuses a command that holds no set", () => {
    for (const command of [{ kind: "CreateComponentSet" }, { kind: "CreateComponentSet", set: null }, { kind: "CreateComponentSet", set: { name: "x" } }, { kind: "UpdateComponentSet", id: id("set-1") }, { kind: "DeleteComponentSet" }]) {
      expect(validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [command] }).ok, JSON.stringify(command)).toBe(false);
    }
  });
});

describe("SetGridSpan and width-override validation", () => {
  const batch = (command: Record<string, unknown>) =>
    validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [{ id: id("rect-1"), ...command }] });
  const ranges = [id("bp-mobile")];

  it("accepts removal forms and clear-all", () => {
    expect(batch({ kind: "SetGridSpan", grid_span: null }).ok).toBe(true);
    expect(batch({ kind: "ClearWidthOverride", range_ids: ranges }).ok).toBe(true);
    expect(batch({ kind: "ClearWidthOverride", range_ids: ranges, properties: null }).ok).toBe(true);
  });

  it("accepts a layout item set and clears", () => {
    expect(batch({ kind: "SetLayoutItem", set: { align_self: "end" } }).ok).toBe(true);
    expect(batch({ kind: "SetLayoutItem", set: { align_self: null } }).ok).toBe(true);
    expect(batch({ kind: "SetLayoutItem", set: { margin: { left: 8, top: 2.5 } } }).ok).toBe(true);
    expect(batch({ kind: "SetLayoutItem", set: { margin: null } }).ok).toBe(true);
    expect(batch({ kind: "SetLayoutItem", set: { keeps_space: true } }).ok).toBe(true);
    expect(batch({ kind: "SetLayoutItem", set: { keeps_space: false } }).ok).toBe(true);
    expect(batch({ kind: "SetLayoutItem", set: { keeps_space: null } }).ok).toBe(true);
  });

  it("rejects malformed fields", () => {
    for (const command of [
      { kind: "SetLayoutItem" },
      { kind: "SetLayoutItem", set: {} },
      { kind: "SetLayoutItem", set: { align_self: "justify" } },
      { kind: "SetLayoutItem", set: { margin: { top: 1001 } } },
      { kind: "SetLayoutItem", set: { margin: { top: 0, left: 0 } } },
      { kind: "SetLayoutItem", set: { keeps_space: "yes" } },
      { kind: "SetGridSpan" },
      { kind: "SetGridSpan", grid_span: 2 },
      { kind: "SetGridSpan", grid_span: { columns: 0 } },
      { kind: "SetGridSpan", grid_span: { columns: 1.5 } },
      { kind: "SetWidthOverride", range_ids: [], set: { visible: false } },
      { kind: "SetWidthOverride", range_ids: ["bp-mobile"], set: { visible: false } },
      { kind: "SetWidthOverride", range_ids: ranges, set: {} },
      { kind: "SetWidthOverride", range_ids: ranges, set: { paint: { kind: "none" } } },
      { kind: "SetWidthOverride", range_ids: ranges, set: { visible: null } },
      { kind: "ClearWidthOverride" },
      { kind: "ClearWidthOverride", range_ids: ranges, properties: [] },
      { kind: "ClearWidthOverride", range_ids: ranges, properties: ["paint"] },
    ]) {
      expect(batch(command).ok, JSON.stringify(command)).toBe(false);
    }
  });

  it("an unknown range or a locked layer is rejected by the engine; ranges can be created, not changed or deleted", () => {
    const base = freshStore().getDocument();
    const engine = new ProposalEngine();
    expect(engine.previewOperations(base, [{ kind: "SetWidthOverride", id: id("rect-1"), range_ids: [id("bp-none")], set: { visible: false } }]).ok).toBe(false);
    expect(engine.previewOperations(base, [{ kind: "SetGridSpan", id: id("locked-1"), grid_span: { columns: 2 } }]).ok).toBe(false);
    const range = { id: id("bp-x"), name: "x", min_width: 700, max_width: null };
    expect(batch({ kind: "DefineBreakpoint", breakpoint: range }).ok).toBe(true);
    for (const breakpoint of [undefined, null, [], { ...range, name: "" }, { ...range, min_width: -1 }, { ...range, max_width: 700 }, { ...range, extra: 1 }]) {
      expect(batch({ kind: "DefineBreakpoint", breakpoint }).ok, JSON.stringify(breakpoint)).toBe(false);
    }
    expect(batch({ kind: "UpdateBreakpoint", breakpoint: { ...range, id: id("bp-mobile") } }).ok).toBe(false);
    expect(batch({ kind: "DeleteBreakpoint" }).ok).toBe(false);
  });
});

describe("SetGridCell validation", () => {
  const batch = (grid_cell: unknown) =>
    validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [{ kind: "SetGridCell", id: id("rect-1"), grid_cell }] });

  it("takes a cell, a row span, an alignment and null", () => {
    for (const cell of [null, { column: 1, row: 1 }, { rows: 3 }, { justify: "stretch", align: "end" }]) {
      expect(batch(cell).ok, JSON.stringify(cell)).toBe(true);
    }
  });

  it("refuses a half cell, a key it does not know and numbers out of range", () => {
    for (const cell of [undefined, 2, { column: 1 }, { row: 1, column: 13 }, { rows: 0 }, { area: "main" }, { align: "middle" }]) {
      expect(batch(cell).ok, JSON.stringify(cell)).toBe(false);
    }
  });
});

describe("a proposal that creates a width range", () => {
  const define = (min_width: number, max_width: number | null): Operation => ({
    kind: "DefineBreakpoint", breakpoint: { id: id("bp-tablet"), name: "Tablet", min_width, max_width },
  });
  const use: Operation = { kind: "SetWidthOverride", id: id("rect-1"), range_ids: [id("bp-tablet")], set: { visible: false } };

  it("is previewed on every page, applied with its first use as one revision, and undone in one step", () => {
    const store = freshStore();
    const base = store.getDocument();
    const engine = new ProposalEngine();
    const alone = engine.previewOperations(base, [define(600, 1024)]);
    expect(alone.ok && alone.value.diff.affected_page_ids).toEqual([id("page-1")]);
    const created = engine.createProposal(base, [define(600, 1024), use], ctx);
    if (!created.ok) throw new Error(created.error.message);
    expect(store.getDocument().manifest.breakpoints).toHaveLength(1);
    expect(engine.applyProposal(store, created.value.id, "owner-1").ok).toBe(true);
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().manifest.breakpoints!.map((range) => range.id.value)).toEqual(["bp-mobile", "bp-tablet"]);
    expect(engine.undoProposal(store, created.value.id).ok).toBe(true);
    expect(content(store.getDocument())).toBe(content(base));
  });

  it("is refused when it overlaps an existing range or comes after its first use", () => {
    const engine = new ProposalEngine();
    expect(engine.createProposal(makeDoc(), [define(599, 1024)], ctx).ok).toBe(false);
    expect(engine.createProposal(makeDoc(), [use, define(600, 1024)], ctx).ok).toBe(false);
    expect(engine.size).toBe(0);
  });

  it("deselecting a new style makes the layer change that uses it unavailable", () => {
    const operations: Operation[] = [
      { kind: "CreateStyle", style: { id: id("style-new"), name: "Lift", kind: "effects", shadows: [] } },
      { kind: "UpdateNode", id: id("rect-1"), patch: { effect_style: "style-new" } },
    ];
    const built = buildProposalDependencyGraph(operations, collectExistingIds(makeDoc()));
    if (!built.ok) throw new Error(built.error.message);
    expect(evaluateProposalSelection(built.graph, operations, ["cmd-1"]).can_approve).toBe(false);
    expect(evaluateProposalSelection(built.graph, operations, ["cmd-0", "cmd-1"]).operations).toHaveLength(2);
    // A style that nothing makes is refused.
    expect(buildProposalDependencyGraph([operations[1]!], collectExistingIds(makeDoc())).ok).toBe(false);
  });

  it("deselecting the range makes the override that uses it unavailable", () => {
    const operations = [define(600, 1024), use];
    const built = buildProposalDependencyGraph(operations, collectExistingIds(makeDoc()));
    if (!built.ok) throw new Error(built.error.message);
    expect(evaluateProposalSelection(built.graph, operations, ["cmd-1"]).can_approve).toBe(false);
    expect(evaluateProposalSelection(built.graph, operations, ["cmd-0", "cmd-1"]).operations).toHaveLength(2);
    expect(buildProposalDependencyGraph([use], collectExistingIds(makeDoc())).ok).toBe(false);
  });

  // `shape` is left out of a layer that has none: its absence is a value, not the whole layer.
  it("a rename meanwhile is no overlap for a proposal that gives or takes a shape", () => {
    for (const before of [{}, { shape: { kind: "star", points: 5, ratio: 0.5 } } as const]) {
      const base = makeDoc();
      Object.assign(base.manifest.pages[0]!.nodes.find((item) => item.id.value === "rect-1")!, before);
      const current = structuredClone(base);
      current.manifest.pages[0]!.nodes.find((item) => item.id.value === "rect-1")!.name = "renamed";
      const shape = "shape" in before ? null : ({ kind: "polygon", sides: 3 } as const);
      expect(staleOverlaps(base, current, [{ kind: "UpdateNode", id: id("rect-1"), patch: { shape } }])).toEqual([]);
    }
  });

  it("a range the document gained meanwhile is shown as a stale overlap", () => {
    const store = freshStore();
    const base = store.getDocument();
    const added = store.applyBatch({ expected_revision: 1, operations: [{ kind: "DefineBreakpoint", breakpoint: { id: id("bp-wide"), name: "Wide", min_width: 1440, max_width: null } }] });
    expect(added.ok).toBe(true);
    expect(staleOverlaps(base, store.getDocument(), [define(600, 1024)]).map((overlap) => overlap.field)).toEqual(["breakpoints"]);
  });
});

describe("SetPlacement validation", () => {
  const batch = (command: Record<string, unknown>) =>
    validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [{ kind: "SetPlacement", id: id("rect-1"), ...command }] });

  it("accepts null (back in flow) and a position", () => {
    expect(batch({ placement: null, position: { x: 1, y: 2 } }).ok).toBe(true);
  });

  it("rejects malformed anchors and positions before anything is previewed", () => {
    const start = { kind: "start", offset: 0 };
    for (const command of [
      {},
      { placement: {} },
      { placement: { x: start } },
      { placement: { x: start, y: { kind: "middle", offset: 0 } } },
      { placement: { x: start, y: { kind: "stretch", start: 0 } } },
      { placement: "end" },
      { placement: null, position: { x: "1", y: 2 } },
    ]) {
      expect(batch(command).ok, JSON.stringify(command)).toBe(false);
    }
  });

  it("an anchor on a top-level layer is rejected by preview, not applied", () => {
    const start = { kind: "start" as const, offset: 0 };
    const preview = new ProposalEngine().previewOperations(makeDoc(), [
      { kind: "SetPlacement", id: id("frame-1"), placement: { x: start, y: start } },
    ]);
    expect(preview.ok).toBe(false);
  });
});

describe("mixed proposals", () => {
  it("applies one batch mixing every kind family as a single revision and undoes it in one step", () => {
    const ops: Operation[] = [
      { kind: "CreateToken", token: { id: id("tok-mix"), name: "ai.mix", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: null } },
      { kind: "CreateNode", node: node("rect-mix", "rect") },
      { kind: "BindToken", node_id: id("rect-mix"), property: "fill", token_id: id("tok-mix") },
      { kind: "SetStyle", id: id("frame-1"), paint: SOLID },
      { kind: "SetLayout", id: id("frame-1"), layout: { kind: "row", gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } },
      { kind: "SetOverride", instance_id: id("inst-1"), key: "btn-label.text.characters", value: "Mixed" },
      { kind: "RenamePage", id: id("page-1"), name: "Mixed" },
    ];
    const store = freshStore();
    const base = store.getDocument();
    const engine = new ProposalEngine();
    const created = engine.createProposal(base, ops, ctx);
    expect(created.ok, JSON.stringify(created.ok ? "" : created.error)).toBe(true);
    if (!created.ok) return;
    const applied = engine.applyProposal(store, created.value.id, "owner-1");
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(store.getRevision()).toBe(2);
    expect(applied.value.revision).toBe(2);
    // stable ids: created ids are exactly what the model chose
    const ids = store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value);
    expect(ids).toContain("rect-mix");
    expect(engine.undoProposal(store, created.value.id).ok).toBe(true);
    expect(content(store.getDocument())).toBe(content(base));
    expect(store.getDocument().tokens.some((t) => t.id.value === "tok-mix")).toBe(false);
  });

  it("rejects the whole proposal when one operation is invalid (nothing applied)", () => {
    const store = freshStore();
    const engine = new ProposalEngine();
    const created = engine.createProposal(store.getDocument(), [
      { kind: "SetStyle", id: id("rect-1"), paint: SOLID },
      { kind: "SetStyle", id: id("missing"), paint: SOLID },
    ], ctx);
    expect(created.ok).toBe(false);
    expect(engine.size).toBe(0);
    expect(store.getRevision()).toBe(1);
  });
});

describe("guide commands from an agent", () => {
  it("are refused when the page, the frame or the new owner is not an id", () => {
    const guide = { id: id("g"), axis: "x", position: 0 };
    for (const command of [
      { kind: "AddGuide", page_id: "page-1", guide },
      { kind: "AddGuide", page_id: id("page-1"), node_id: "frame", guide },
      { kind: "AddGuide", page_id: id("page-1"), guide: { axis: "x", position: 0 } },
      { kind: "UpdateGuide", page_id: id("page-1"), id: id("g"), to: "frame" },
    ]) {
      const result = validateOperationBatch({ schema_version: "1", document_id: "doc-cov", commands: [command] });
      expect(result.ok, JSON.stringify(command)).toBe(false);
    }
  });
});

describe("a saved move to another page", () => {
  const move: Operation = { kind: "MoveNodeToPage", id: id("locked-1"), page_id: id("page-2") };
  const pages = (store: DocumentStore) => {
    for (const [at, pageId] of ["page-2", "page-3"].entries()) {
      store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "CreatePage", id: id(pageId), name: `Page ${at + 2}` }] });
    }
    return store;
  };
  const run = (store: DocumentStore, operation: Operation) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  };

  it("is not stale after another edit of the layer", () => {
    const store = pages(freshStore());
    const base = store.getDocument();
    run(store, { kind: "UpdateNode", id: id("rect-1"), patch: { name: "Renamed" } });
    run(store, { kind: "UpdateNode", id: id("inst-1"), patch: { name: "Renamed" } });
    expect(staleOverlaps(base, store.getDocument(), [{ ...move, id: id("inst-1") }])).toEqual([]);
  });

  it("is stale when the layer has moved to a third page meanwhile", () => {
    const store = pages(freshStore());
    const base = store.getDocument();
    run(store, { ...move, id: id("inst-1"), page_id: id("page-3") });
    expect(staleOverlaps(base, store.getDocument(), [{ ...move, id: id("inst-1") }])).toMatchObject([
      { target_id: "inst-1", field: "MoveNodeToPage", at_proposal: '"page-1"', now: '"page-3"', proposed: '"page-2"' },
    ]);
  });
});
