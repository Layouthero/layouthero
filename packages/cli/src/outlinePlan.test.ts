// The engine is the only author of an outline or flatten plan. Every kind
// of plan it makes must apply to a DocumentStore in one batch, be accepted,
// come back with ONE undo to the old bytes, and leave a document that
// exports.
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { instantiateRustWasmHost, type RustWasmHost } from "@layouthero/renderer";

const node = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

const stroke = (id: string, thickness: number, over: Record<string, unknown> = {}) => ({
  id, visible: true, thickness, align: "center", cap: "butt", join: "miter", dash: [],
  color: { r: 10, g: 20, b: 30, a: 255 }, ...over,
});

const lineSurface = (strokes: unknown[], over: Record<string, unknown> = {}) => ({
  curves: [{ id: "c1", p0: { x: 10, y: 50 }, c1: { x: 10, y: 50 }, c2: { x: 90, y: 50 }, p1: { x: 90, y: 50 } }],
  strokes, path_open: true, ...over,
});

const makeDoc = (nodes: Node[], ordered: string[]): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
    pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: ordered.map(parseId) }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

const artifact = path.resolve(import.meta.dirname, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const hasEngine = fs.existsSync(artifact);

let host: RustWasmHost | null = null;
beforeAll(async () => {
  if (hasEngine) host = await instantiateRustWasmHost(fs.readFileSync(artifact));
});

// Document content without the bookkeeping that undo legitimately advances
// (revision, updated_at), as in packages/core/src/ux11.test.ts.
const content = (doc: Document) => {
  const copy = JSON.parse(JSON.stringify(doc)) as { manifest: { revision?: number; updated_at?: string } };
  delete copy.manifest.revision;
  delete copy.manifest.updated_at;
  return JSON.stringify(copy);
};

function checkPlan(doc: Document, operations: unknown[]) {
  const before = content(doc);
  const store = new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: operations as never });
  expect(applied.ok, JSON.stringify(applied)).toBe(true);
  expect(content(store.getDocument())).not.toBe(before);
  const exported = exportHtml(store.getDocument(), { format: "html", width: 800 });
  expect(exported.files[0]?.content).toContain("<html");
  const undone = store.undo();
  expect(undone.ok, JSON.stringify(undone)).toBe(true);
  expect(content(store.getDocument())).toBe(before);
}

describe("engine outline and flatten plans, through the built engine", () => {
  it.runIf(hasEngine)("a line without a fill outlines in place", () => {
    const doc = makeDoc([node("line", { surface: lineSurface([stroke("s1", 10)]) as never })], ["line"]);
    const plan = host!.outlineStroke!(doc, "line");
    expect(plan.ok, JSON.stringify(plan)).toBe(true);
    expect(plan.operations).toHaveLength(1);
    checkPlan(doc, plan.operations!);
  });

  it.runIf(hasEngine)("a Fill layer in a row is outlined and flattened at the width it is drawn at", () => {
    // Stored 10 px wide in a row 560 px wide: the two boxes, the gaps and the padding leave it 320.
    const box = (id: string) => node(id, { parent_id: parseId("row"), geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 }, paint: { kind: "solid", r: 40, g: 90, b: 200, a: 255 } });
    const rowOf = (strokes: unknown[]) => makeDoc([
      node("board", { kind: "frame", geometry: { x: 100, y: 50, width: 640, height: 420, rotation: 0 }, children: [parseId("row")] }),
      node("row", {
        kind: "frame", parent_id: parseId("board"), geometry: { x: 40, y: 40, width: 560, height: 120, rotation: 0 }, children: ["left", "fill", "right"].map(parseId),
        layout: { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" },
      }),
      box("left"),
      { ...box("fill"), size_mode: ["fill", "fixed"], geometry: { x: 0, y: 0, width: 10, height: 40, rotation: 0 }, surface: { strokes } as never },
      box("right"),
    ], ["board"]);
    // The interface gives the document as its store holds it.
    const held = (doc: Document) => new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") }).getDocument();
    const boxAfter = (doc: Document, plan: ReturnType<NonNullable<RustWasmHost["outlineStroke"]>>, name: string) => {
      expect(plan.ok, JSON.stringify(plan)).toBe(true);
      const store = new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
      expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations as never }).ok).toBe(true);
      const { x, y, width, height } = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.name === name)!.geometry;
      return [x, y, width, height];
    };
    // Counted from the row, wherever the row itself stands.
    const stroked = rowOf([stroke("s1", 8)]);
    const plain = rowOf([]);
    expect(boxAfter(stroked, host!.outlineStroke!(held(stroked), "fill"), "fill outline")).toEqual([120, 10, 320, 40]);
    expect(boxAfter(stroked, host!.flatten!(held(stroked), ["fill"]), "fill")).toEqual([120, 10, 320, 40]);
    expect(boxAfter(plain, host!.flatten!(held(plain), ["fill", "right"]), "fill")).toEqual([120, 10, 430, 40]);
  });

  it.runIf(hasEngine)("a filled layer gets the outline above it", () => {
    const doc = makeDoc([node("box", {
      paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 },
      surface: lineSurface([stroke("s1", 10)]) as never,
    })], ["box"]);
    const plan = host!.outlineStroke!(doc, "box");
    expect(plan.ok, JSON.stringify(plan)).toBe(true);
    expect(plan.operations!.map((op) => (op as { kind: string }).kind)).toEqual(["CreateNode", "MoveNode", "UpdateNode"]);
    checkPlan(doc, plan.operations!);
  });

  it.runIf(hasEngine)("a gradient stroke paint moves to the fill", () => {
    const gradient = { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: { r: 9, g: 8, b: 7, a: 255 } }, { id: "b", offset: 1, color: { r: 1, g: 2, b: 3, a: 255 } }] } };
    const doc = makeDoc([node("line", { surface: lineSurface([stroke("s1", 10, { paint: gradient })]) as never })], ["line"]);
    const plan = host!.outlineStroke!(doc, "line");
    expect(plan.ok, JSON.stringify(plan)).toBe(true);
    expect((plan.operations![0] as { patch: { surface: { fills: { paint: { kind: string } }[] } } }).patch.surface.fills[0].paint.kind).toBe("gradient");
    checkPlan(doc, plan.operations!);
  });

  it.runIf(hasEngine)("a second visible stroke keeps its layer and the outline goes above", () => {
    const doc = makeDoc([node("line", { surface: lineSurface([stroke("s1", 10), stroke("s2", 4)]) as never })], ["line"]);
    const plan = host!.outlineStroke!(doc, "line");
    expect(plan.ok, JSON.stringify(plan)).toBe(true);
    expect((plan.operations![0] as { kind: string }).kind).toBe("CreateNode");
    const patch = (plan.operations![2] as { patch: { surface: { strokes: { id: string }[] } } }).patch.surface;
    expect(patch.strokes.map((s) => s.id)).toEqual(["s2"]);
    checkPlan(doc, plan.operations!);
  });

  it.runIf(hasEngine)("two layers flatten onto the bottommost", () => {
    const doc = makeDoc([
      node("top", { geometry: { x: 40, y: 10, width: 20, height: 20, rotation: 0 } }),
      node("bottom", { geometry: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } }),
    ], ["bottom", "top"]);
    const plan = host!.flatten!(doc, ["top", "bottom"]);
    expect(plan.ok, JSON.stringify(plan)).toBe(true);
    expect((plan.operations![0] as { id: { value: string } }).id.value).toBe("bottom");
    checkPlan(doc, plan.operations!);
  });

  it.runIf(hasEngine)("a union flattens from its parts", () => {
    const doc = makeDoc([
      node("u", { children: [parseId("a"), parseId("b")], surface: { boolean: { op: "union", argument_ids: ["a", "b"] } } as never }),
      node("a", { parent_id: parseId("u"), geometry: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } }),
      node("b", { parent_id: parseId("u"), geometry: { x: 40, y: 10, width: 20, height: 20, rotation: 0 } }),
    ], ["u"]);
    const plan = host!.flatten!(doc, ["u"]);
    expect(plan.ok, JSON.stringify(plan)).toBe(true);
    expect((plan.operations![0] as { id: { value: string } }).id.value).toBe("u");
    expect(plan.operations!.slice(1).map((op) => (op as { kind: string }).kind)).toEqual(["DeleteNode", "DeleteNode"]);
    checkPlan(doc, plan.operations!);
  });

  it.runIf(hasEngine)("a hidden layer refuses to flatten", () => {
    const doc = makeDoc([node("a", {}), node("b", { visible: false })], ["a", "b"]);
    expect(() => host!.flatten!(doc, ["a", "b"])).toThrow(/hidden/);
  });
});
