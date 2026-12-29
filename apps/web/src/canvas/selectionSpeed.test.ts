// V5-F11: what reads the selection after a command chose thousands of layers. A search that is fast is no use when
// each change then looks up every chosen layer in the whole page.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, planRenames, renameRule, type Document, type Node, type NodeKind, type Page } from "@layouthero/core";
import { geometryFieldBlockReason, MULTI_GEOMETRY_FIELDS, setFlagCommand, updateNodesGeometryCommand } from "./nodeCommand.ts";
import { renamePages } from "./rename.ts";
import { selectionBlock } from "./selection.ts";
import { selectionSurfaceAvailability } from "./selectionSurface.ts";

function node(id: string, kind: NodeKind, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}

const layers = Array.from({ length: 9_990 }, (_, i) => node(`n${i}`, "rect", { parent_id: parseId(`s${i % 10}`) }));
const frames = Array.from({ length: 10 }, (_, i) => node(`s${i}`, "frame", { children: layers.filter((_, at) => at % 10 === i).map((item) => item.id) }));
const page: Page = { id: parseId("page-1"), name: "page-1", nodes: [...frames, ...layers], ordered_root_ids: frames.map((item) => item.id) };
const document: Document = {
  manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [page], active_branch: null, revision: 1 },
  tokens: [], components: [],
};
const chosen = layers.slice(0, 5_000).map((item) => item.id.value);

const timed = (work: () => unknown): number => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

describe("5,000 layers chosen in a page of 10,000", () => {
  const ids = { document, pageId: "page-1", ids: chosen };

  it("says which mask and boolean actions can run within 100 ms", () => {
    expect(timed(() => selectionSurfaceAvailability(document, "page-1", chosen))).toBeLessThan(100);
  });

  it("builds a typed position for all of them within 100 ms", () => {
    let built: ReturnType<typeof updateNodesGeometryCommand> | undefined;
    expect(timed(() => (built = updateNodesGeometryCommand({ ...ids, field: "x", value: 3 })))).toBeLessThan(100);
    expect(built?.ok && built.batch.operations.length).toBe(5_000);
  });

  it("asks why each field is only read, as the inspector does, within 100 ms", () => {
    const nodes = layers.slice(0, 5_000);
    expect(timed(() => MULTI_GEOMETRY_FIELDS.map((field) => nodes.map((item) => geometryFieldBlockReason(page, item, field))))).toBeLessThan(100);
  });

  it("builds hiding all of them within 100 ms", () => {
    expect(timed(() => setFlagCommand({ ...ids, field: "visible", value: false }))).toBeLessThan(100);
  });

  // What the canvas asks when a key goes through the chosen layers.
  it("asks of each whether it can be chosen within 100 ms", () => {
    expect(timed(() => chosen.filter((id) => selectionBlock(page, id).ok))).toBeLessThan(100);
  });

  // An arrow key with nearly all of the page chosen. The core searched the page for every one of them, several
  // times: 2.2 s here, and about 0.25 s with the places of the layers listed once.
  it("applies a move of 9,000 within 1.5 s", () => {
    const built = updateNodesGeometryCommand({ ...ids, ids: layers.slice(0, 9_000).map((item) => item.id.value), field: "x", value: 7 });
    const store = new DocumentStore({ document });
    let ok = false;
    const took = timed(() => (ok = built.ok && store.applyBatch({ expected_revision: store.getRevision(), operations: built.batch.operations }).ok));
    expect(ok).toBe(true);
    expect(took).toBeLessThan(1500);
  });

  it("plans a rename of all of them within 100 ms", () => {
    let changed = 0;
    expect(timed(() => (changed = planRenames(document, { pages: renamePages(document, "page-1", "selection", chosen), name: renameRule({ kind: "number", pattern: "Layer {n}", start: 1, padding: 0 }) }).changed))).toBeLessThan(100);
    expect(changed).toBe(5_000);
  });
});
