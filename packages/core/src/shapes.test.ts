// V5-F07 `shapes.1`: polygons, stars, arcs and stroke heads. The cases are shared with the Rust core.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/shape-geometry-cases.json";
import {
  DocumentStore,
  SHAPES_FEATURE,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  drawnReach,
  parseDocumentJson,
  headGeometry,
  parseId,
  documentInUse,
  parseClipboardPayload,
  planClipboardPaste,
  serializeClipboard,
  serializeClipboardPayload,
  shapeOutline,
  toJson,
  type CubicCurve,
  type Document,
  type LayerShape,
  type Node,
  type NodeSurface,
  type Operation,
  type StrokeHead,
  type StrokeLayer,
} from "./index";

type Row = number[];

const curve = (row: Row, i: number): CubicCurve => ({
  id: `c${i}`,
  p0: { x: row[0]!, y: row[1]! },
  c1: { x: row[2]!, y: row[3]! },
  c2: { x: row[4]!, y: row[5]! },
  p1: { x: row[6]!, y: row[7]! },
});
const rows = (curves: readonly CubicCurve[]): Row[] => curves.map((c) => [c.p0.x, c.p0.y, c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.p1.x, c.p1.y]);
const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/** The straight sides of a closed outline with handles at the thirds. */
function sides(vertices: number[][]): Row[] {
  return vertices.map(([x, y], i) => {
    const [x2, y2] = vertices[(i + 1) % vertices.length]!;
    return [x!, y!, round3(x! + (x2! - x!) / 3), round3(y! + (y2! - y!) / 3), round3(x! + ((x2! - x!) * 2) / 3), round3(y! + ((y2! - y!) * 2) / 3), x2!, y2!];
  });
}

const lines = cases.lines as unknown as Record<string, Row[]>;
const lineSurface = (name: string): NodeSurface => ({ curves: lines[name]!.map(curve) });

const stroke = (over: Partial<StrokeLayer>): StrokeLayer => ({
  id: "s", visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, ...over,
});

describe("shape outlines", () => {
  it.each(cases.outlines)("$name", (item) => {
    const got = rows(shapeOutline(item.shape as LayerShape, item.width, item.height));
    if (item.vertices) expect(got).toEqual(sides(item.vertices));
    else if (item.curves) expect(got).toEqual(item.curves);
    else {
      expect(got).toHaveLength(item.count!);
      expect(got.slice(0, item.first!.length)).toEqual(item.first);
    }
  });
});

describe("stroke heads", () => {
  it.each(cases.heads)("$name", (item) => {
    const surface = lineSurface(item.line);
    const got = headGeometry(surface, item.thickness, item.start as StrokeHead | undefined, item.end as StrokeHead | undefined);
    if (item.curves === "same") expect(rows(got.surface.curves ?? [])).toEqual(lines[item.line]);
    else if (item.curves) expect(rows(got.surface.curves ?? [])).toEqual(item.curves);
    expect(got.marks.map((mark) => (mark.kind === "circle" ? { circle: [mark.center.x, mark.center.y, mark.radius] } : { polygon: mark.points.map((p) => [p.x, p.y]) }))).toEqual(item.marks);
  });

  it.each(cases.networks)("$name", (item) => {
    const got = headGeometry({ network: item.network }, item.thickness, item.start as StrokeHead, item.end as StrokeHead);
    expect(Object.fromEntries(got.surface.network!.vertices.map((v) => [v.id, [v.x, v.y]]))).toEqual(item.vertices);
    expect(got.marks).toHaveLength(item.marks);
  });

  it.each(cases.reach)("reach of $name", (item) => {
    const strokes = item.strokes.map((value) => stroke(value as Partial<StrokeLayer>));
    expect(drawnReach({ ...lineSurface(item.line), strokes })).toBe(item.reach);
  });
});

const solid = { kind: "solid" as const, r: 10, g: 20, b: 30, a: 255 };

function layer(id: string, kind: Node["kind"], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parseId("root"), children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: solid, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}

function document(layers: Node[]): Document {
  const root = layer("root", "frame", { parent_id: null, children: layers.map((node) => node.id), geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 } });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...layers], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const stored = (doc: Document, id: string): Node => doc.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;

describe("a layer with a shape", () => {
  it.each(cases.layers)("$name", (item) => {
    const node = layer("layer", item.kind as Node["kind"], {
      ...(item.shape !== undefined ? { shape: item.shape as unknown as LayerShape } : {}),
      ...(item.surface ? { surface: item.surface as unknown as NodeSurface } : {}),
    });
    const read = parseDocumentJson(JSON.stringify(document([node])));
    if (item.error) expect(read.ok ? "" : read.error.message).toContain(item.error);
    else expect(read.ok ? "" : read.error.message).toBe("");
  });

  it("the commands store, refuse and remove it, and name the feature while it is there", () => {
    const store = new DocumentStore({ document: document(cases.commands.layers.map(({ id, kind }) => layer(id, kind as Node["kind"]))) });
    for (const step of cases.commands.steps) {
      const before = toJson(store.getDocument());
      const id = step.update ?? step.create!.id;
      const operation: Operation = step.update
        ? { kind: "UpdateNode", id: parseId(step.update), patch: step.patch as never }
        : { kind: "CreateNode", node: layer(step.create!.id, step.create!.kind as Node["kind"], { shape: step.create!.shape as unknown as LayerShape, parent_id: null }), page_id: parseId("pg") };
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
      if (step.error) {
        expect(result.ok ? "" : result.error.message).toContain(step.error);
        expect(toJson(store.getDocument())).toBe(before);
        continue;
      }
      expect(result.ok ? "" : result.error.message).toBe("");
      const node = stored(store.getDocument(), id);
      expect("shape" in node ? node.shape : null).toEqual(step.shape);
      if (step.features) {
        expect(computeRequiredFeatures(store.getDocument()).filter((name) => name === SHAPES_FEATURE)).toEqual(step.features);
      }
    }
  });

  it("is one undo step and survives a save and a load", () => {
    const store = new DocumentStore({ document: document([layer("box", "rect")]) });
    const plain = toJson(store.getDocument());
    const shape: LayerShape = { kind: "star", points: 5, ratio: 0.382 };
    store.applyBatch({ expected_revision: 1, operations: [{ kind: "UpdateNode", id: parseId("box"), patch: { shape } }] });
    const saved = toJson(store.getDocument());
    expect(JSON.parse(saved).manifest.required_features).toContain(SHAPES_FEATURE);
    const back = parseDocumentJson(saved);
    expect(back.ok && stored(back.value, "box").shape).toEqual(shape);
    store.undo();
    expect(stored(store.getDocument(), "box").shape).toBeUndefined();
    expect(JSON.parse(toJson(store.getDocument())).manifest.pages).toEqual(JSON.parse(plain).manifest.pages);
  });

  it("is named by a head alone, on a component layer and in a release snapshot", () => {
    expect(SUPPORTED_FORMAT_FEATURES).toContain(SHAPES_FEATURE);
    const head = layer("line", "rect", { surface: { curves: lines.level!.map(curve), path_open: true, strokes: [stroke({ end_head: "arrow" })] } });
    expect(computeRequiredFeatures(document([head]))).toContain(SHAPES_FEATURE);
    const star = layer("star", "rect", { parent_id: null, shape: { kind: "star", points: 5, ratio: 0.4 } });
    const component = { id: parseId("c"), name: "C", root_node_id: parseId("star"), nodes: [star], overrides_whitelist: [] };
    expect(computeRequiredFeatures({ ...document([]), components: [component] } as Document)).toContain(SHAPES_FEATURE);
    const release = { version: "1.0.0", content_hash: "0", manifest: { version: "1.0.0", content_hash: "0", components: [], contract_changes: [] }, components: [component] };
    expect(computeRequiredFeatures({ ...document([]), library: { releases: [release] } } as unknown as Document)).toContain(SHAPES_FEATURE);
    expect(computeRequiredFeatures(document([layer("box", "rect")]))).not.toContain(SHAPES_FEATURE);
  });
});

describe("a shape and line ends travel with their layer", () => {
  const star: LayerShape = { kind: "star", points: 6, ratio: 0.5, radius: 2 };
  const headed: NodeSurface = { curves: lines.level!.map(curve), path_open: true, strokes: [stroke({ start_head: "circle", end_head: "arrow" })] };
  const source = (): Document =>
    document([layer("star", "rect", { parent_id: null, shape: star }), layer("line", "rect", { parent_id: null, surface: headed })]);
  const pageNodes = (doc: Document) => doc.manifest.pages[0]!.nodes;

  it("into another project by copy and paste", () => {
    const from = source();
    const text = serializeClipboardPayload(serializeClipboard(from, "pg", ["star", "line"]));
    const parsed = parseClipboardPayload(text);
    if (!parsed.ok) throw new Error(parsed.message);
    const target = document([]);
    let next = 0;
    const planned = planClipboardPaste({ document: target, pageId: "pg", payload: parsed.payload, idFactory: () => parseId(`copy-${++next}`) });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    expect(store.applyBatch({ expected_revision: 1, operations: planned.operations }).ok).toBe(true);
    const made = new Set(Object.values(planned.id_map));
    const copies = pageNodes(store.getDocument()).filter((node) => made.has(node.id.value));
    expect(copies.map((node) => node.shape)).toContainEqual(star);
    expect(copies.flatMap((node) => node.surface?.strokes ?? []).map((s) => [s.start_head, s.end_head])).toEqual([["circle", "arrow"]]);
    expect(computeRequiredFeatures(store.getDocument())).toContain(SHAPES_FEATURE);
  });

  it("through a component, a published release, a pin and a detached instance", () => {
    const nodes = [layer("main", "frame", { parent_id: null, children: [parseId("part")] }), layer("part", "rect", { parent_id: parseId("main"), shape: star })];
    const store = new DocumentStore({ document: document([]) });
    const run = (operation: Operation) => {
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
      if (!result.ok) throw new Error(`${operation.kind}: ${result.error.message}`);
      return store.getDocument();
    };
    run({ kind: "CreateComponent", component: { id: parseId("comp"), name: "Star", root_node_id: parseId("main"), nodes, overrides_whitelist: [] } });
    run({ kind: "PublishLibraryRelease", version: "v1" });
    run({ kind: "UpdateComponent", id: parseId("comp"), patch: { node_patches: [{ id: parseId("part"), patch: { shape: { kind: "polygon", sides: 4 } } }] } });
    const pinned = run({ kind: "PinLibraryRelease", version: "v1" });
    expect(documentInUse(pinned).components[0]!.nodes[1]!.shape).toEqual(star);
    run({ kind: "CreateInstance", id: parseId("inst"), component_id: parseId("comp"), page_id: parseId("pg") });
    const detached = run({ kind: "DetachInstance", instance_id: parseId("inst") });
    expect(pageNodes(detached).map((node) => node.shape).filter(Boolean)).toEqual([star]);
  });
});
