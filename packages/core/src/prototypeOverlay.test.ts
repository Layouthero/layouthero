// Prototype overlays (prototype.2): action/overlay keys, the feature gate, close_overlay targets.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  createPrototypeLinkBatch,
  packArchive,
  parseDocumentJson,
  parseId,
  prototypeDiagnostics,
  toJson,
  unpackArchiveBytes,
  validateStrict,
  type Batch,
  type Document,
  type Node,
  type PrototypeLinkInput,
} from "./index";

function makeNode(id: string, kind: Node["kind"], parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
  };
}

/** Frames fa (child btn) and modal (child x); a root rect `loose`. */
function makeDoc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-ov"), project_id: parseId("proj-ov"), title: "Overlay",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("page-1"), name: "Page 1",
        nodes: [
          makeNode("fa", "frame", null, ["btn"]), makeNode("btn", "rect", "fa"),
          makeNode("modal", "frame", null, ["x"]), makeNode("x", "rect", "modal"),
          makeNode("loose", "rect", null),
        ],
        ordered_root_ids: [parseId("fa"), parseId("modal"), parseId("loose")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}

const PAGE = parseId("page-1");
const OPEN = { modal: true, position: "center" } as const;

function add(store: DocumentStore, id: string, source: string, target: string, extra: Partial<PrototypeLinkInput> = {}) {
  return store.applyBatch(
    createPrototypeLinkBatch(store.getDocument(), PAGE, {
      id: parseId(id), sourceNodeId: parseId(source), trigger: "click", targetFrameId: parseId(target), ...extra,
    }),
  );
}

function overlayStore(): DocumentStore {
  const store = new DocumentStore({ document: makeDoc() });
  expect(add(store, "open", "btn", "modal", { action: "open_overlay", overlay: { ...OPEN, close_on_outside_click: true } }).ok).toBe(true);
  expect(add(store, "close", "x", "modal", { action: "close_overlay" }).ok).toBe(true);
  return store;
}

const linksOf = (document: Document) => document.manifest.pages[0]!.prototype?.links ?? [];

function move(store: DocumentStore, id: string, parent: string | null) {
  return store.applyBatch({
    expected_revision: store.getDocument().manifest.revision,
    operations: [{ kind: "MoveNode", id: parseId(id), parent_id: parent ? parseId(parent) : null }],
  });
}

describe("prototype.2 gate", () => {
  it("is declared only by documents with an action link, inside document.json too", () => {
    expect(SUPPORTED_FORMAT_FEATURES).toContain("prototype.2");
    const plain = new DocumentStore({ document: makeDoc() });
    expect(add(plain, "nav", "btn", "modal").ok).toBe(true);
    expect(computeRequiredFeatures(plain.getDocument())).toContain("prototype.1");
    expect(computeRequiredFeatures(plain.getDocument())).not.toContain("prototype.2");
    expect(toJson(plain.getDocument())).not.toContain("required_features");
    expect(toJson(plain.getDocument())).not.toContain("action");

    const wire = JSON.parse(toJson(overlayStore().getDocument()));
    expect(wire.manifest.format_version).toBe(1);
    expect(wire.manifest.required_features).toEqual(["prototype.2"]);
    expect(wire.manifest.pages[0].prototype.links).toEqual([
      { id: "open", source_node_id: "btn", trigger: "click", target_frame_id: "modal", action: "open_overlay",
        overlay: { modal: true, position: "center", close_on_outside_click: true } },
      { id: "close", source_node_id: "x", trigger: "click", target_frame_id: "modal", action: "close_overlay" },
    ]);
  });

  it("round trips through JSON and a project archive with the same bytes", async () => {
    const document = overlayStore().getDocument();
    const text = toJson(document);
    const parsed = parseDocumentJson(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(toJson(parsed.value)).toBe(text);

    const wire = JSON.parse(text);
    const packed = await packArchive({ document: wire, assets: {}, manifest: { assets: {} } });
    expect(packed.errors).toEqual([]);
    expect(packed.archive?.manifest.required_features).toEqual(expect.arrayContaining(["prototype.1", "prototype.2"]));
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(JSON.stringify(unpacked.archive?.document)).toBe(JSON.stringify(wire));
  });

  it("a build that does not know the feature refuses the document before reading links", () => {
    const wire = JSON.parse(toJson(overlayStore().getDocument()));
    // Stand in for an older build: the same check, with a feature this build does not have.
    wire.manifest.required_features = ["prototype.99"];
    const parsed = parseDocumentJson(JSON.stringify(wire));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error.code).toBe("UNSUPPORTED_VERSION");
  });
});

describe("validation of action links", () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ["unknown action", { action: "set_variant" }],
    ["explicit navigate", { action: "navigate" }],
    ["open without overlay", { action: "open_overlay" }],
    ["overlay without action", { overlay: OPEN }],
    ["overlay on close", { action: "close_overlay", overlay: OPEN, target_frame_id: "fa" }],
    ["bad position", { action: "open_overlay", overlay: { modal: true, position: "middle" } }],
    ["non-boolean modal", { action: "open_overlay", overlay: { modal: "yes", position: "top" } }],
    ["non-boolean outside click", { action: "open_overlay", overlay: { ...OPEN, close_on_outside_click: 1 } }],
    ["unknown overlay key", { action: "open_overlay", overlay: { ...OPEN, x: 4 } }],
    ["close targeting another frame", { action: "close_overlay", target_frame_id: "modal" }],
  ];

  it.each(bad)("command and load reject: %s", (_name, patch) => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    const { target_frame_id: target = "modal", ...keys } = patch;
    const batch: Batch = {
      expected_revision: store.getDocument().manifest.revision,
      operations: [{
        kind: "CreatePrototypeLink", page_id: PAGE, id: parseId("l1"), source_node_id: parseId("btn"),
        trigger: "click", target_frame_id: parseId(target as string), ...keys,
      } as never],
    };
    expect(store.applyBatch(batch).ok).toBe(false);
    expect(toJson(store.getDocument())).toBe(before);

    const wire = JSON.parse(before);
    wire.manifest.pages[0].prototype = {
      links: [{ id: "l1", source_node_id: "btn", trigger: "click", target_frame_id: target, ...keys }],
    };
    expect(parseDocumentJson(JSON.stringify(wire)).ok).toBe(false);
  });

  it("refuses close_overlay on a layer that no frame owns", () => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(add(store, "l1", "loose", "fa", { action: "close_overlay" }).ok).toBe(false);
  });
});

describe("close_overlay target follows the layer", () => {
  it("retargets when the source moves to another frame, and undo restores the bytes", () => {
    const store = overlayStore();
    const before = linksOf(store.getDocument())[1];
    expect(move(store, "x", "fa").ok).toBe(true);
    expect(linksOf(store.getDocument())[1]!.target_frame_id.value).toBe("fa");
    expect(validateStrict(store.getDocument()).ok).toBe(true);
    expect(parseDocumentJson(toJson(store.getDocument())).ok).toBe(true);
    expect(store.undo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(linksOf(store.getDocument())[1]).toEqual(before);
  });

  it("a source moved out of every frame still loads and keeps its link", () => {
    const store = overlayStore();
    expect(move(store, "x", null).ok).toBe(true);
    expect(linksOf(store.getDocument())[1]!.target_frame_id.value).toBe("modal");
    expect(parseDocumentJson(toJson(store.getDocument())).ok).toBe(true);
  });

  it("deleting the overlay frame reports dangling links and keeps them", () => {
    const store = overlayStore();
    expect(store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "DeleteNode", id: parseId("modal") }],
    }).ok).toBe(true);
    const page = store.getDocument().manifest.pages[0]!;
    expect(page.prototype?.links).toHaveLength(2);
    const codes = prototypeDiagnostics(page).filter((d) => d.code !== "no_start_frame").map((d) => [d.code, d.linkId]);
    expect(codes).toEqual([["dangling_target", "open"], ["dangling_source", "close"], ["dangling_target", "close"]]);
    expect(parseDocumentJson(toJson(store.getDocument())).ok).toBe(true);
  });
});
