// V5-F07 `paint.path-box.1`: points written for one size are drawn in another. The cases are shared with the Rust core.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/shape-geometry-cases.json";
import {
  DocumentStore,
  PATH_BOX_FEATURE,
  computeRequiredFeatures,
  documentInUse,
  parseClipboardPayload,
  parseDocumentJson,
  parseId,
  planClipboardPaste,
  serializeClipboard,
  serializeClipboardPayload,
  stretchedSurface,
  toJson,
  type Document,
  type Node,
  type NodeSurface,
  type Operation,
} from "./index";

const shared = cases.pathBox;
const solid = { kind: "solid" as const, r: 10, g: 20, b: 30, a: 255 };

function layer(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: parseId("root"), children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: solid, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}

function document(layers: Node[]): Document {
  const root = layer("root", { kind: "frame", parent_id: null, children: layers.map((node) => node.id), geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 } });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...layers], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
      breakpoints: [{ ...shared.commands.breakpoint, id: parseId(shared.commands.breakpoint.id) }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const stored = (doc: Document, id: string): Node => doc.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;

describe("points written for one size", () => {
  it.each(shared.stretch)("$name", (item) => {
    const surface: NodeSurface = {
      path_box: item.pathBox,
      ...(item.curves
        ? { curves: item.curves.map((c, i) => ({ id: `c${i}`, p0: { x: c[0]!, y: c[1]! }, c1: { x: c[2]!, y: c[3]! }, c2: { x: c[4]!, y: c[5]! }, p1: { x: c[6]!, y: c[7]! } })) }
        : { network: { vertices: item.vertices!.map(([x, y], i) => ({ id: `v${i}`, x: x!, y: y! })), edges: [], regions: [] } }),
    };
    const got = stretchedSurface(surface, item.width, item.height);
    expect(got.path_box).toBeUndefined();
    const points = item.curves
      ? got.curves!.map((c) => [c.p0.x, c.p0.y, c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.p1.x, c.p1.y])
      : got.network!.vertices.map((v) => [v.x, v.y]);
    expect(points).toEqual(item.want);
  });

  it("a surface without a box is the same object", () => {
    const surface: NodeSurface = { curves: [] };
    expect(stretchedSurface(surface, 10, 10)).toBe(surface);
  });

  it.each(shared.refusals)("refuses $name", (item) => {
    const read = parseDocumentJson(JSON.stringify(document([layer("layer", { surface: item.surface as unknown as NodeSurface })])));
    expect(read.ok ? "" : read.error.message).toContain(item.error);
  });

  it("the commands write the size an old path had, and name the feature", () => {
    const { layers, steps } = shared.commands;
    const store = new DocumentStore({ document: document(layers.map((item) => layer(item.id, { surface: item.surface as unknown as NodeSurface }))) });
    for (const step of steps as Record<string, unknown>[]) {
      const id = (step.update ?? step.place ?? step.override) as string;
      const operation = (
        step.update
          ? { kind: "UpdateNode", id: parseId(id), patch: step.patch }
          : step.place
            ? { kind: "SetPlacement", id: parseId(id), placement: step.placement }
            : { kind: "SetWidthOverride", id: parseId(id), range_ids: [parseId(shared.commands.breakpoint.id)], set: step.set }
      ) as Operation;
      const before = toJson(store.getDocument());
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
      if (step.error) {
        expect(result.ok ? "" : result.error.message).toContain(step.error);
        expect(toJson(store.getDocument())).toBe(before);
      } else expect(result.ok ? "" : result.error.message).toBe("");
      expect(stored(store.getDocument(), id).surface?.path_box ?? null, JSON.stringify(step)).toEqual(step.pathBox);
      expect(computeRequiredFeatures(store.getDocument()).includes(PATH_BOX_FEATURE), JSON.stringify(step)).toBe(step.feature);
    }
  });

  it("one undo gives the old path back", () => {
    const curves = [{ id: "a", p0: { x: 0, y: 0 }, c1: { x: 1, y: 1 }, c2: { x: 2, y: 2 }, p1: { x: 100, y: 100 } }];
    const store = new DocumentStore({ document: document([layer("path", { surface: { curves } })]) });
    const before = toJson(store.getDocument());
    store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: parseId("path"), patch: { geometry: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } } }] });
    store.undo();
    const settled = (text: string): string => text.replace(/"revision":\d+|"updated_at":"[^"]*"/g, "");
    expect(settled(toJson(store.getDocument()))).toBe(settled(before));
  });
});

describe("a published component", () => {
  it("names the feature when only its release holds a path_box", () => {
    const node = layer("p", { parent_id: null, surface: { path_box: { width: 1, height: 1 } } });
    const release = { version: "1.0.0", components: [{ id: parseId("k"), name: "K", root_node_id: parseId("p"), nodes: [node] }] };
    const published = { ...document([]), library: { releases: [release] } } as unknown as Document;
    expect(computeRequiredFeatures(published)).toContain(PATH_BOX_FEATURE);
    expect(computeRequiredFeatures(document([]))).not.toContain(PATH_BOX_FEATURE);
  });
});

describe("a layer with a path box travels with it", () => {
  const curves = [{ id: "a", p0: { x: 0, y: 0 }, c1: { x: 1, y: 1 }, c2: { x: 2, y: 2 }, p1: { x: 40, y: 20 } }];
  const box = { width: 40, height: 20 };
  const pageNodes = (doc: Document): Node[] => doc.manifest.pages[0]!.nodes;

  it("into another project by copy and paste", () => {
    const from = document([layer("path", { surface: { curves, path_box: box } })]);
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(from, "pg", ["path"])));
    if (!parsed.ok) throw new Error(parsed.message);
    const target = document([]);
    let next = 0;
    const planned = planClipboardPaste({ document: target, pageId: "pg", payload: parsed.payload, idFactory: () => parseId(`copy-${++next}`) });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    expect(store.applyBatch({ expected_revision: 1, operations: planned.operations }).ok).toBe(true);
    const made = new Set(Object.values(planned.id_map));
    expect(pageNodes(store.getDocument()).filter((node) => made.has(node.id.value)).map((node) => node.surface?.path_box)).toEqual([box]);
    expect(computeRequiredFeatures(store.getDocument())).toContain(PATH_BOX_FEATURE);
  });

  it("through a component, its published release, a pin, an instance and a detach", () => {
    const part = layer("part", { parent_id: null, surface: { curves, path_box: box } });
    const store = new DocumentStore({ document: document([]) });
    const run = (operation: Operation): Document => {
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
      if (!result.ok) throw new Error(result.error.message);
      return store.getDocument();
    };
    run({ kind: "CreateComponent", component: { id: parseId("comp"), name: "C", root_node_id: parseId("part"), nodes: [part], overrides_whitelist: ["name"] } });
    run({ kind: "PublishLibraryRelease", version: "v1" });
    run({ kind: "PinLibraryRelease", version: "v1" });
    expect(documentInUse(store.getDocument()).components[0]!.nodes[0]!.surface?.path_box).toEqual(box);
    run({ kind: "CreateInstance", id: parseId("inst"), component_id: parseId("comp"), page_id: parseId("pg") });
    const detached = run({ kind: "DetachInstance", instance_id: parseId("inst") });
    expect(pageNodes(detached).map((node) => node.surface?.path_box).filter(Boolean)).toEqual([box]);
  });

  it("through an edit of the component's own layer, which writes the size it had", () => {
    const part = layer("part", { parent_id: null, surface: { curves } });
    const store = new DocumentStore({ document: document([]) });
    store.applyBatch({ expected_revision: 1, operations: [{ kind: "CreateComponent", component: { id: parseId("comp"), name: "C", root_node_id: parseId("part"), nodes: [part], overrides_whitelist: ["name"] } }] });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateComponent", id: parseId("comp"), patch: { node_patches: [{ id: parseId("part"), patch: { geometry: { x: 0, y: 0, width: 300, height: 100, rotation: 0 } } }] } }] });
    expect(result.ok ? "" : result.error.message).toBe("");
    expect(store.getDocument().components[0]!.nodes[0]!.surface?.path_box).toEqual({ width: 100, height: 100 });
  });
});
