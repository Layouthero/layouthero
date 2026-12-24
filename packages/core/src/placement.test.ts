// layout.out-of-flow.1: validation, SetPlacement (one revision, undo), wire/archive round trip,
// feature gating, instance overrides, old-document compatibility.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  createNewerFormatNotice,
  decodeArchiveBytes,
  fromJson,
  inspectRawDocumentForNewerFormat,
  isAnchored,
  listUnsupportedFeatures,
  packArchive,
  parseDocumentJson,
  parseId,
  parsePropertyPath,
  placementError,
  resolveAxisAnchor,
  setPlacementBatch,
  toJson,
  unpackArchiveBytes,
  validateStrict,
  nodeToRustWire,
  type Component,
  type Document,
  type Node,
  type Placement,
} from "./index";

function makeNode(id: string, kind: Node["kind"], parent: string | null, children: string[] = [], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId),
    visible: true,
    locked: false,
    geometry: { x: 4, y: 6, width: 12, height: 12, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...over,
  };
}

const PAGE = parseId("page-1");

/** Column stack `stack` with a text-ish rect `row` and a `badge`; a loose root. */
function makeDoc(badgePlacement?: Placement): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-pl"),
      project_id: parseId("proj-pl"),
      title: "Placement",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: PAGE,
          name: "Page 1",
          nodes: [
            makeNode("stack", "frame", null, ["row", "badge"], {
              layout: { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
              geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
            }),
            makeNode("row", "rect", "stack"),
            makeNode("badge", "rect", "stack", [], badgePlacement ? { placement: badgePlacement } : {}),
            makeNode("loose", "rect", null),
          ],
          ordered_root_ids: [parseId("stack"), parseId("loose")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

/** Document bytes without the revision counter and timestamp (undo is a new revision). */
function contentBytes(document: Document): string {
  const copy = structuredClone(document);
  copy.manifest.revision = 1;
  copy.manifest.updated_at = "2026-12-21T00:00:00Z";
  return toJson(copy);
}

const BADGE: Placement = { x: { kind: "end", offset: 12 }, y: { kind: "start", offset: 12 } };
const node = (doc: Document, id: string): Node => doc.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;

describe("placementError", () => {
  const parent = parseId("stack");
  const base = { parent_id: parent, size_mode: ["fixed", "fixed"] };
  it("accepts a valid placement and an absent one", () => {
    expect(placementError({ ...base, placement: BADGE }, "n")).toBeNull();
    expect(placementError({ ...base }, "n")).toBeNull();
    expect(placementError({ ...base, placement: null }, "n")).toBeNull();
    expect(
      placementError(
        { parent_id: parent, size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 0, end: 4 }, y: { kind: "center", offset: -2 } } },
        "n",
      ),
    ).toBeNull();
  });
  it.each([
    ["a root", { parent_id: null, placement: BADGE, size_mode: ["fixed", "fixed"] }, /PLACEMENT_WITHOUT_PARENT/],
    ["a non-finite offset", { ...base, placement: { ...BADGE, x: { kind: "end", offset: Number.NaN } } }, /finite number/],
    ["an offset past the coordinate limit", { ...base, placement: { ...BADGE, y: { kind: "start", offset: 2e9 } } }, /coordinate limit/],
    ["an unknown anchor kind", { ...base, placement: { ...BADGE, x: { kind: "scale", offset: 1 } } }, /kind must be one of/],
    ["an extra anchor field", { ...base, placement: { ...BADGE, x: { kind: "start", offset: 1, end: 2 } } }, /not a start anchor field/],
    ["an extra placement field", { ...base, placement: { ...BADGE, z: BADGE.x } }, /not a placement field/],
    ["a missing axis", { ...base, placement: { x: BADGE.x } }, /placement\.y must be an object/],
    ["fill without a stretch anchor", { ...base, size_mode: ["fill", "fixed"], placement: BADGE }, /needs a stretch anchor/],
    ["stretch without fill", { ...base, placement: { ...BADGE, y: { kind: "stretch", start: 0, end: 0 } } }, /must be fill/],
  ])("rejects %s", (_name, input, message) => {
    expect(placementError(input, "n")).toMatch(message);
  });
});

describe("SetPlacement", () => {
  it("pins a node in one validated revision and one undo restores the exact bytes", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = contentBytes(store.getDocument());
    const result = store.applyBatch(setPlacementBatch(store.getDocument(), parseId("badge"), BADGE));
    expect(result.ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.manifest.revision).toBe(2);
    expect(node(doc, "badge").placement).toEqual(BADGE);
    expect(isAnchored(node(doc, "badge"))).toBe(true);
    expect(validateStrict(fromJson(toJson(doc))).ok).toBe(true);
    expect(store.undo({ expected_revision: 2 }).ok).toBe(true);
    expect(contentBytes(store.getDocument())).toBe(before);
    expect(node(store.getDocument(), "badge").placement).toBeUndefined();
    expect(store.redo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(node(store.getDocument(), "badge").placement).toEqual(BADGE);
  });

  it("null puts the node back in flow and drops the key; position is kept in the same revision", () => {
    const store = new DocumentStore({ document: makeDoc(BADGE) });
    const detach = setPlacementBatch(store.getDocument(), parseId("badge"), null, { x: 290, y: 12 });
    expect(store.applyBatch(detach).ok).toBe(true);
    const badge = node(store.getDocument(), "badge");
    expect("placement" in badge).toBe(false);
    expect(badge.geometry).toMatchObject({ x: 290, y: 12 });
    expect(store.getDocument().manifest.revision).toBe(2);
    expect(toJson(store.getDocument())).not.toContain("placement");
  });

  it("normalises size_mode so the stored node is valid (stretch -> fill, other anchors never fill)", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const bar: Placement = { x: { kind: "stretch", start: 8, end: 8 }, y: { kind: "start", offset: 0 } };
    expect(store.applyBatch(setPlacementBatch(store.getDocument(), parseId("badge"), bar)).ok).toBe(true);
    expect(node(store.getDocument(), "badge").size_mode).toEqual(["fill", "fixed"]);
    expect(store.applyBatch(setPlacementBatch(store.getDocument(), parseId("badge"), BADGE)).ok).toBe(true);
    expect(node(store.getDocument(), "badge").size_mode).toEqual(["fixed", "fixed"]);
  });

  it("rejects a root, bad offsets, a missing node and a locked node; the document is untouched", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    const root = store.applyBatch(setPlacementBatch(store.getDocument(), parseId("loose"), BADGE));
    expect(root.ok).toBe(false);
    if (!root.ok) expect(root.error.message).toMatch(/PLACEMENT_WITHOUT_PARENT/);
    const nan = store.applyBatch(
      setPlacementBatch(store.getDocument(), parseId("badge"), { ...BADGE, x: { kind: "end", offset: Number.NaN } }),
    );
    expect(nan.ok).toBe(false);
    const missing = store.applyBatch(setPlacementBatch(store.getDocument(), parseId("nope"), BADGE));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("NODE_NOT_FOUND");
    const locked = makeDoc();
    node(locked, "badge").locked = true;
    const lockedStore = new DocumentStore({ document: locked });
    expect(lockedStore.applyBatch(setPlacementBatch(lockedStore.getDocument(), parseId("badge"), BADGE)).ok).toBe(false);
    expect(toJson(store.getDocument())).toBe(before);
    expect(store.getDocument().manifest.revision).toBe(1);
  });

  it("moving an anchored node to the page root is refused", () => {
    const store = new DocumentStore({ document: makeDoc(BADGE) });
    const moved = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "MoveNode", id: parseId("badge"), parent_id: null }],
    });
    expect(moved.ok).toBe(false);
  });

  it("a property patch cannot leave an anchored axis inconsistent", () => {
    const store = new DocumentStore({ document: makeDoc(BADGE) });
    const fill = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("badge"), patch: { size_mode: ["fill", "fixed"] } }],
    });
    expect(fill.ok).toBe(false);
  });
});

describe("anchor maths", () => {
  it("matches the engine for each anchor kind (parent 320, child 12)", () => {
    expect(resolveAxisAnchor({ kind: "start", offset: 12 }, 320, 12)).toEqual({ offset: 12, size: 12 });
    expect(resolveAxisAnchor({ kind: "end", offset: 12 }, 320, 12)).toEqual({ offset: 296, size: 12 });
    expect(resolveAxisAnchor({ kind: "end", offset: 12 }, 768, 12).offset).toBe(768 - 12 - 12);
    expect(resolveAxisAnchor({ kind: "center", offset: 4 }, 320, 12)).toEqual({ offset: 158, size: 12 });
    expect(resolveAxisAnchor({ kind: "stretch", start: 10, end: 30 }, 320, 0)).toEqual({ offset: 10, size: 280 });
    expect(resolveAxisAnchor({ kind: "stretch", start: 10, end: 30 }, 320, 0, 0, 100)).toEqual({ offset: 10, size: 100 });
  });
});

describe("round trip and wire", () => {
  it("toJson/fromJson keep the placement and nodeToRustWire carries it", () => {
    const doc = makeDoc(BADGE);
    const json = toJson(doc);
    expect(json).toContain('"placement":{"x":{"kind":"end","offset":12},"y":{"kind":"start","offset":12}}');
    expect(toJson(fromJson(json))).toBe(json);
    expect(node(fromJson(json), "badge").placement).toEqual(BADGE);
    expect(nodeToRustWire(node(doc, "badge")).placement).toEqual(BADGE);
    expect("placement" in nodeToRustWire(node(doc, "row"))).toBe(false);
  });

  it("parseDocumentJson refuses an invalid stored placement", () => {
    const wire = JSON.parse(toJson(makeDoc(BADGE)));
    const mutate = (edit: (n: Record<string, any>) => void): string => {
      const copy = JSON.parse(JSON.stringify(wire));
      edit(copy.manifest.pages[0].nodes.find((n: any) => n.id === "badge"));
      return JSON.stringify(copy);
    };
    expect(parseDocumentJson(JSON.stringify(wire)).ok).toBe(true);
    expect(parseDocumentJson(mutate((n) => (n.placement.x.kind = "bogus"))).ok).toBe(false);
    expect(parseDocumentJson(mutate((n) => (n.size_mode = ["fill", "fixed"]))).ok).toBe(false);
    expect(parseDocumentJson(mutate((n) => (n.parent_id = null))).ok).toBe(false);
  });

  it("round-trips through a .lhproj archive and declares layout.out-of-flow.1", async () => {
    const wire = JSON.parse(toJson(makeDoc(BADGE)));
    const packed = await packArchive({ document: wire, assets: {}, manifest: { assets: {} } });
    expect(packed.errors).toEqual([]);
    expect(packed.archive?.manifest.required_features).toContain("layout.out-of-flow.1");
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(JSON.stringify(unpacked.archive?.document)).toBe(JSON.stringify(wire));
    expect(node(fromJson(JSON.stringify(unpacked.archive?.document)), "badge").placement).toEqual(BADGE);
  });
});

describe("feature gating", () => {
  const featureName = "layout.out-of-flow.1";
  it("is computed from the content, including component nodes, and listed as supported", () => {
    expect(SUPPORTED_FORMAT_FEATURES).toContain(featureName);
    expect(computeRequiredFeatures(JSON.parse(toJson(makeDoc())))).not.toContain(featureName);
    expect(computeRequiredFeatures(JSON.parse(toJson(makeDoc(BADGE))))).toContain(featureName);
    const raw = JSON.parse(toJson(makeDoc()));
    raw.components = [{ nodes: [{ ...JSON.parse(JSON.stringify(raw.manifest.pages[0].nodes[2])), placement: BADGE }] }];
    expect(computeRequiredFeatures(raw)).toContain(featureName);
  });

  it("a build without the feature refuses the document, names it and keeps the file", () => {
    const wire = JSON.parse(toJson(makeDoc(BADGE)));
    wire.manifest.required_features = computeRequiredFeatures(wire);
    const supported = SUPPORTED_FORMAT_FEATURES as unknown as string[];
    const index = supported.indexOf(featureName);
    expect(index).toBeGreaterThanOrEqual(0);
    supported.splice(index, 1); // what a build older than this feature looks like
    try {
      expect(listUnsupportedFeatures(wire.manifest.required_features)).toEqual([featureName]);
      const refused = inspectRawDocumentForNewerFormat(wire);
      expect(refused.newerFormat?.unsupportedFeatures).toEqual([featureName]);
      expect(refused.newerFormat?.preserveOriginal).toBe(true);
      expect(refused.newerFormat?.downgrade).toBe("forbidden");
      expect(refused.newerFormat?.message).toContain(`required features: ${featureName}`);
      expect(createNewerFormatNotice({ requiredFeatures: [featureName] }).message).toContain("Update LayoutHero");
    } finally {
      supported.splice(index, 0, featureName);
    }
    expect(inspectRawDocumentForNewerFormat(wire).newerFormat).toBeUndefined();
  });
});

describe("instances do not override placement", () => {
  it("parsePropertyPath rejects placement with a clear message", () => {
    const component = {
      id: parseId("cmp"),
      root_node_id: parseId("stack"),
      nodes: [makeNode("stack", "frame", null, ["badge"]), makeNode("badge", "rect", "stack", [], { placement: BADGE })],
    } as unknown as Component;
    for (const key of ["placement", "badge.placement"]) {
      const parsed = parsePropertyPath(component, key);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toMatch(/placement cannot be overridden on an instance/);
    }
    expect(parsePropertyPath(component, "badge.visible").ok).toBe(true); // other keys unchanged
  });
});

describe("backward compatibility", () => {
  it("keeps format_version 1 and writes no placement key when unused", () => {
    expect(FORMAT_VERSION).toBe(1);
    expect(toJson(makeDoc())).not.toContain("placement");
  });

  it("old fixture archives load unchanged and re-save to the same bytes, with unchanged features", async () => {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__");
    const names = readdirSync(dir).filter((n) => /doc-v1\.lhproj$/.test(n) && !n.includes("future"));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const bytes = new Uint8Array(readFileSync(path.join(dir, name)));
      const unpacked = await unpackArchiveBytes(bytes);
      expect(unpacked.errors, name).toEqual([]);
      const entry = decodeArchiveBytes(bytes).entries.find((e) => e.name === "document.json")!;
      const original = new TextDecoder().decode(entry.data);
      const resaved = toJson(fromJson(original));
      expect(resaved, name).not.toContain("placement");
      // Same digest the pre-placement (and pre-prototype) build produced for this document.
      expect(createHash("sha256").update(resaved).digest("hex"), name).toBe(
        "3e5ee49d56d87d6e0407ce6f13cec78299a1ff315b1c1fa45a9febf8b99cec99",
      );
      expect(unpacked.archive?.manifest.required_features ?? [], name).not.toContain("layout.out-of-flow.1");
      expect(computeRequiredFeatures(JSON.parse(original)), name).not.toContain("layout.out-of-flow.1");
    }
  });
});
