// V5-F11 0.4.10 part A: speed. Medians of five runs, printed, and held to the brief's limits.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, replaceValue, selectionValues, type Document, type Node } from "./index";

function layer(id: string, parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function bigDesign(layerCount: number): Document {
  const nodes: Node[] = [];
  const root = layer("root", null, { kind: "frame", geometry: { x: 0, y: 0, width: 2000, height: 2000, rotation: 0 } });
  nodes.push(root);
  for (let i = 0; i < layerCount; i += 1) {
    root.children.push(parseId(`n${i}`));
    nodes.push(layer(`n${i}`, "root", {
      paint: { kind: "solid", r: i % 2 === 0 ? 200 : 0, g: i % 2 === 0 ? 0 : 200, b: 0, a: 255 },
      surface: {
        fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 0, b: 0, a: 255 } } }],
        strokes: [{ id: "s", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 200, g: 0, b: 0, a: 255 } }],
      },
    }));
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

function styledDesign(layerCount: number): Document {
  // Six levels: root, then two children at each level down to the leaves. Leaves carry a
  // token binding, a saved style and a mode; the design has token collections with modes.
  const nodes: Node[] = [];
  const byId = new Map<string, Node>();
  const add = (node: Node) => { nodes.push(node); byId.set(node.id.value, node); if (node.parent_id) byId.get(node.parent_id.value)!.children.push(node.id); return node; };
  add(layer("root", null, { kind: "frame", geometry: { x: 0, y: 0, width: 2000, height: 2000, rotation: 0 },
    layout: { kind: "row", gap: 4, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" }, token_bindings: { gap: parseId("space") } }));
  const levelParents = ["root"];
  for (let level = 1; level <= 4 && nodes.length < layerCount; level += 1) {
    const next: string[] = [];
    for (const parent of levelParents) {
      if (nodes.length >= layerCount) break;
      const child = add(layer(`lvl${level}-${parent}`, parent, {
        kind: "frame",
        layout: { kind: "row", gap: 8, padding: { top: 2, right: 2, bottom: 2, left: 2 }, align: "start" },
        token_bindings: { padding: parseId("space") }, modes: { brandCol: "b" },
      }));
      next.push(child.id.value);
    }
    levelParents.length = 0; levelParents.push(...next);
  }
  let leaf = 0;
  while (nodes.length < layerCount) {
    const parent = levelParents[leaf % levelParents.length]!;
    add(layer(`leaf-${leaf}`, parent, {
      paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 },
      token_bindings: { fill: parseId("brand") },
      style: "card", effect_style: "fx",
      modes: { brandCol: "b" },
    }));
    leaf += 1;
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [
      { id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: { r: 12, g: 34, b: 56, a: 255 }, alias: null, collection: parseId("brandCol"), mode_values: { b: { value: { r: 0, g: 0, b: 200, a: 255 } } } },
      { id: parseId("space"), name: "Space", kind: { kind: "spacing" }, value: 8, alias: null },
    ],
    components: [],
    token_collections: [{ id: parseId("brandCol"), name: "Brand", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
    styles: [
      { id: parseId("card"), name: "Card", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 9, g: 8, b: 7, a: 255 } } }] },
      { id: parseId("fx"), name: "Fx", kind: "effects", shadows: [{ id: "sh", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 1, color: { r: 1, g: 1, b: 1, a: 255 } }] },
    ],
  };
}

describe("selectionValues speed with styles, variables and modes", () => {
  it("lists 5,000 layers in six levels under 200 ms", () => {
    const doc = styledDesign(5000);
    const times: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      const { rows } = selectionValues(doc, parseId("page-1"), [parseId("root")]);
      times.push(performance.now() - start);
      expect(rows.length).toBeGreaterThan(0);
    }
    console.log(`selectionValues styled 5,000 layers: median ${median(times).toFixed(1)} ms (${times.map((t) => t.toFixed(1)).join(", ")})`);
    expect(median(times)).toBeLessThan(200);
  });

  it("replaces 1,000 places on styled layers and applies the batch under 500 ms", () => {
    const doc = styledDesign(1005);
    const uses = doc.manifest.pages[0]!.nodes.filter((node) => node.id.value.startsWith("leaf-")).slice(0, 1000).map((node) => ({ layer: node.id.value, property: "fill", item: "f", field: "color" }));
    expect(uses).toHaveLength(1000);
    const times: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      const result = replaceValue(doc, uses, { kind: "value", value: { r: 0, g: 0, b: 200, a: 255 } });
      if (!result.ok) throw new Error(`refused: ${result.reason}`);
      const store = new DocumentStore({ document: structuredClone(doc) });
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: result.batch.operations });
      if (!made.ok) throw new Error(`batch refused: ${made.error.message}`);
      times.push(performance.now() - start);
    }
    console.log(`replaceValue styled 1,000 places + apply: median ${median(times).toFixed(1)} ms (${times.map((t) => t.toFixed(1)).join(", ")})`);
    expect(median(times)).toBeLessThan(500);
  });
});

describe("selectionValues speed", () => {
  it("lists 5,000 layers under 200 ms", () => {
    const doc = bigDesign(5000);
    const times: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      const { rows } = selectionValues(doc, parseId("page-1"), [parseId("root")]);
      times.push(performance.now() - start);
      expect(rows.length).toBeGreaterThan(0);
    }
    console.log(`selectionValues 5,000 layers: median ${median(times).toFixed(1)} ms (${times.map((t) => t.toFixed(1)).join(", ")})`);
    expect(median(times)).toBeLessThan(200);
  });

  it("replaces 1,000 places and applies the batch under 500 ms", () => {
    const doc = bigDesign(1000);
    const uses = Array.from({ length: 1000 }, (_, i) => ({ layer: `n${i}`, property: "paint", field: "color" }));
    const times: number[] = [];
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      const result = replaceValue(doc, uses, { kind: "value", value: { r: 0, g: 0, b: 200, a: 255 } });
      if (!result.ok) throw new Error(`refused: ${result.reason}`);
      const store = new DocumentStore({ document: structuredClone(doc) });
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: result.batch.operations });
      if (!made.ok) throw new Error(`batch refused: ${made.error.message}`);
      times.push(performance.now() - start);
    }
    console.log(`replaceValue 1,000 places + apply: median ${median(times).toFixed(1)} ms (${times.map((t) => t.toFixed(1)).join(", ")})`);
    expect(median(times)).toBeLessThan(500);
  });
});
