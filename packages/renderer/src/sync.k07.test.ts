// K07 stage 2: `sameJson` (structural) must answer exactly like the text comparison it replaced,
// and `diffDocuments` must report what a text comparison of every node field reports.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { PATCHABLE_FIELDS, diffDocuments, sameJson, sameJsonByText } from "./sync.ts";

function rng(seed: number): () => number {
  let a = (seed + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rand = () => number;
const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

const LEAVES: unknown[] = [
  0, -0, 1, 1.5, -1, 1e21, Number.NaN, Number.POSITIVE_INFINITY, "", "a", "b", "\u00e9", "1", true, false, null,
  undefined, () => 1, Symbol("s"),
];

function randomValue(r: Rand, depth: number): unknown {
  const roll = r();
  if (depth > 3 || roll < 0.4) return LEAVES[int(r, 0, LEAVES.length - 1)];
  if (roll < 0.65) {
    return Array.from({ length: int(r, 0, 4) }, () => randomValue(r, depth + 1));
  }
  const out: Record<string, unknown> = {};
  const keys = ["a", "b", "c", "d", "kind", "x"];
  for (let i = 0; i < int(r, 0, 4); i += 1) out[keys[int(r, 0, keys.length - 1)]!] = randomValue(r, depth + 1);
  return out;
}

/** A copy that differs in a random place, in key order only, or not at all. */
function perturb(r: Rand, value: unknown): unknown {
  if (Array.isArray(value)) {
    const copy = value.map((item) => perturb(r, item));
    const roll = r();
    if (roll < 0.15 && copy.length > 0) copy[int(r, 0, copy.length - 1)] = randomValue(r, 3);
    else if (roll < 0.25) copy.push(randomValue(r, 3));
    else if (roll < 0.3) copy.pop();
    return copy;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, perturb(r, v)] as const);
    const roll = r();
    if (roll < 0.15 && entries.length > 1) entries.reverse();
    else if (roll < 0.3) entries.push([["a", "b", "c", "z"][int(r, 0, 3)]!, randomValue(r, 3)]);
    else if (roll < 0.4 && entries.length > 0) entries.splice(int(r, 0, entries.length - 1), 1);
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries) out[k] = v;
    return out;
  }
  return r() < 0.1 ? randomValue(r, 3) : value;
}

describe("K07 stage 2 sameJson", () => {
  it("answers like the JSON text comparison on random values, key order included", () => {
    let equal = 0;
    let different = 0;
    for (let seed = 0; seed < 60000; seed += 1) {
      const r = rng(seed);
      const a = randomValue(r, 0);
      const b = r() < 0.6 ? perturb(r, a) : randomValue(r, 0);
      const expected = sameJsonByText(a, b);
      if (expected) equal += 1;
      else different += 1;
      expect(sameJson(a, b)).toBe(expected);
      expect(sameJson(b, a)).toBe(expected);
    }
    expect(equal).toBeGreaterThan(5000);
    expect(different).toBeGreaterThan(5000);
  });

  it("handles toJSON values by text", () => {
    expect(sameJson(new Date(5), new Date(5))).toBe(true);
    expect(sameJson(new Date(5), new Date(6))).toBe(false);
  });
});

function rect(i: number, r: Rand): Node {
  return {
    id: parseId(`n${i}`),
    kind: "rect",
    name: `n${i}`,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: int(r, 0, 99), y: int(r, 0, 99), width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: int(r, 0, 255), g: 0, b: 0, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function documentOf(nodes: Node[], revision: number): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("d"),
      project_id: parseId("p"),
      title: "t",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null,
      revision,
    },
    tokens: [],
    components: [],
  };
}

describe("K07 stage 2 diffDocuments", () => {
  it("reports the node fields a text comparison finds, and falls back on anything else", () => {
    let patches = 0;
    let structural = 0;
    for (let seed = 0; seed < 600; seed += 1) {
      const r = rng(seed + 90000);
      const nodes = Array.from({ length: int(r, 2, 12) }, (_, i) => rect(i, r));
      const before = documentOf(nodes, 1);
      const copy = JSON.parse(JSON.stringify(nodes)) as Node[];
      for (const node of copy) {
        if (r() > 0.35) continue;
        switch (int(r, 0, 8)) {
          case 0:
            node.geometry = { ...node.geometry, x: node.geometry.x + int(r, 0, 3) };
            break;
          case 1:
            node.paint = { kind: "solid", r: int(r, 0, 255), g: 1, b: 2, a: 255 };
            break;
          case 2:
            node.name = r() < 0.5 ? "renamed" : node.name;
            break;
          case 3:
            node.visible = !node.visible;
            break;
          case 4:
            node.size_mode = [r() < 0.5 ? "fill" : "fixed", "fixed"];
            break;
          case 5:
            node.semantic_role = r() < 0.5 ? "button" : null; // not patchable
            break;
          case 6:
            node.layout_grids = [];
            break; // ignored field
          case 7:
            // A key only the new node has, and a key only the old node has.
            (node as unknown as Record<string, unknown>).text = { name: "t", chars: "x" };
            delete (node as unknown as Record<string, unknown>).variant;
            break;
          default:
            // Same content, keys written in another order: the text comparison sees a change.
            node.geometry = { rotation: 0, height: node.geometry.height, width: node.geometry.width, y: node.geometry.y, x: node.geometry.x };
            break;
        }
      }
      const after = documentOf(copy, 2);
      const diff = diffDocuments(before, after);

      // Oracle: the old comparison, field by field, by text.
      const ignored = new Set(["layout_grids", "baseline_grid"]);
      const patchable = new Set<string>(PATCHABLE_FIELDS);
      const expectedChanges: Array<{ id: string; fields: string[] }> = [];
      let expectStructural = false;
      for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i] as unknown as Record<string, unknown>;
        const b = copy[i] as unknown as Record<string, unknown>;
        const fields: string[] = [];
        for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (ignored.has(key) || sameJsonByText(a[key], b[key])) continue;
          if (!patchable.has(key)) expectStructural = true;
          else fields.push(key);
        }
        if (fields.length > 0) expectedChanges.push({ id: nodes[i]!.id.value, fields });
      }
      if (expectStructural) {
        structural += 1;
        expect(diff.structural).toBe(true);
      } else {
        patches += 1;
        expect(diff.structural).toBe(false);
        expect(diff.changes.map((c) => ({ id: c.id, fields: Object.keys(c.fields) }))).toEqual(expectedChanges);
      }
    }
    expect(patches).toBeGreaterThan(100);
    expect(structural).toBeGreaterThan(30);
  });
});

describe("P1-B-05 pictures of an edit in progress", () => {
  it("other content under one revision is a patch only when it is said to be a preview", () => {
    const r = rng(1);
    const before = documentOf([rect(1, r), rect(2, r)], 4);
    const page = before.manifest.pages[0]!;
    const moved = { ...page.nodes[1]!, geometry: { ...page.nodes[1]!.geometry, x: 500 } };
    const during: Document = { ...before, manifest: { ...before.manifest, pages: [{ ...page, nodes: [page.nodes[0]!, moved] }] } };
    expect(diffDocuments(before, during)).toMatchObject({ structural: true, why: "content changed without a new revision" });
    const diff = diffDocuments(before, during, { sameRevision: true });
    expect(diff.structural).toBe(false);
    expect(diff.changes.map((change) => change.id)).toEqual(["n2"]);
    expect(diff.revision).toBe(diff.baseRevision);
  });
});
