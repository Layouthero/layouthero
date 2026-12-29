// V5-F11 0.4.10 part A: random proof. Replace a value by another, in 200 seeded designs, and
// undo gives the design back; replacing a value by itself changes nothing that is seen.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  drawnFace,
  familyFace,
  parseDocumentJson,
  parseId,
  replaceValue,
  resolveNodeCorners,
  resolveNodeLayout,
  resolveNodePaint,
  resolveNodeTypography,
  surfaceSlots,
  selectionValues,
  withBoundValues,
  type Document,
  type Node,
  type SelectionValueRow,
} from "./index";

/** The layers as they are seen: variables written in, and a typography variable over the text. Only drawing fields: a binding taken off is not a change of the look. */
function seenPages(document: Document): unknown {
  return withBoundValues(document).manifest.pages.map((page) => page.nodes.map((node) => {
    const text = (() => {
      const base = node.text && resolveNodeTypography(document, node, "light")
        ? (() => { const style = resolveNodeTypography(document, node, "light")!; const face = familyFace(style.font_family, style.font_weight, document.fonts);
            return { ...node.text!, font_size: style.font_size, line_height: style.line_height, ...(style.letter_spacing !== undefined ? { letter_spacing: style.letter_spacing } : {}), ...(face ? { font_id: face.id } : {}) }; })()
        : node.text;
      if (!base?.runs) return base;
      const baseFace = drawnFace(base, null, document.fonts);
      return { ...base, runs: base.runs.map((run) => ({
        ...run,
        ...(run.italic === false ? { italic: undefined } : {}),
        ...(baseFace && run.font_family === baseFace.family ? { font_family: undefined } : {}),
        ...(baseFace && run.font_weight === baseFace.weight ? { font_weight: undefined } : {}),
      })) };
    })();
    let surface: Record<string, unknown> | null = node.surface ? structuredClone(node.surface) as Record<string, unknown> : null;
    const corners = resolveNodeCorners(document, node, "light");
    if (corners) (surface ??= {}).corners = corners;
    if (surface) for (const slot of surfaceSlots(surface)) { const holder = slot.holder as Record<string, unknown>; delete holder[slot.property === "color" ? "color_token" : "width_token"]; if (slot.property === "color") delete holder.color_opacity; }
    return { kind: node.kind, name: node.name, visible: node.visible, geometry: node.geometry, layout: resolveNodeLayout(document, node, "light"), paint: resolveNodePaint(document, node, "light"), surface, text: text ?? null, opacity: node.opacity ?? null };
  }));
}

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const PALETTE = [rgb(200, 0, 0), rgb(0, 0, 200), rgb(0, 200, 0), rgb(9, 9, 9), rgb(250, 240, 230)];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0; state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(rng: () => number, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;

function layer(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...pick(mulberry32(1), PALETTE) },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function makeDesign(seed: number): Document {
  const rng = mulberry32(seed);
  const nodes: Node[] = [];
  const count = 4 + Math.floor(rng() * 8);
  for (let i = 0; i < count; i += 1) {
    const id = `n${i}`;
    const kind = pick(rng, ["rect", "frame", "text"] as const);
    const extra: Partial<Node> = { kind, paint: { kind: "solid", ...pick(rng, PALETTE) } };
    if (rng() < 0.5) {
      extra.surface = {
        fills: [
          { id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: pick(rng, PALETTE) } },
          ...(rng() < 0.5 ? [{
            id: "g1", visible: true, opacity: 1, blend: "normal",
            paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [
              { id: "s1", offset: 0, color: pick(rng, PALETTE) },
              { id: "s2", offset: 1, color: pick(rng, PALETTE) },
            ] } },
          }] : []),
        ],
        strokes: [{ id: "st", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: pick(rng, PALETTE) }],
        shadows: [{ id: "sh", visible: true, kind: "outer" as const, blur: 4, spread: 0, offset_x: 0, offset_y: 1, color: pick(rng, PALETTE) }],
      };
    }
    if (rng() < 0.4) {
      const gap = pick(rng, [4, 8, 12]);
      extra.layout = rng() < 0.5
        ? { kind: "row", gap, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" }
        : { kind: "grid", columns: 2, gap, row_gap: 6, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" };
    }
    if (rng() < 0.3) extra.surface = { ...extra.surface, corners: { radii: [pick(rng, [0, 6, 12]), 6, 6, 6], smooth: 0, proportion_lock: false } };
    if (kind === "text") {
      extra.text = {
        characters: "Hello", font_size: pick(rng, [14, 16, 20]), font_id: pick(rng, ["inter-regular-4.0", "inter-bold-4.0"]),
        ...(rng() < 0.5 ? { runs: [{ start: 0, end: 2, color: pick(rng, PALETTE), font_size: 24 }] } : {}),
      };
    }
    if (rng() < 0.25) extra.token_bindings = { fill: parseId("brand") };
    if (rng() < 0.2) extra.style = "card";
    nodes.push(layer(id, extra));
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }],
    components: [],
    styles: [{ id: parseId("card"), name: "Card", kind: "appearance", fills: [{ id: "cf", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(9, 8, 7) } }] }],
  };
}

function replacement(rng: () => number, row: SelectionValueRow): unknown {
  switch (row.kind) {
    case "color": {
      const other = PALETTE.find((color) => JSON.stringify(color) !== JSON.stringify(row.value))!;
      return rng() < 0.5 ? other : pick(rng, PALETTE.filter((color) => JSON.stringify(color) !== JSON.stringify(row.value)));
    }
    case "font": {
      const old = row.value as { family: string; weight: number; italic: boolean };
      return rng() < 0.5
        ? { family: old.family === "Inter" ? "Amiri" : "Inter", weight: 400, italic: !old.italic }
        : { family: old.family, weight: old.weight === 400 ? 700 : 400, italic: !old.italic };
    }
    case "text_size": return pick(rng, [12, 20, 28].filter((size) => size !== row.value))!;
    case "corner": return pick(rng, [3, [1, 2, 3, 4], 9].filter((value) => JSON.stringify(value) !== JSON.stringify(row.value)))!;
    case "gap": return pick(rng, [4, 10, 16].filter((value) => value !== row.value))!;
    case "padding": return pick(rng, [6, [1, 2, 3, 4], 10].filter((value) => JSON.stringify(value) !== JSON.stringify(row.value)))!;
  }
}

const signature = (rows: SelectionValueRow[], changed: Set<string>): string[] =>
  rows
    .map((row) => {
      const uses = row.uses.filter((use) => !changed.has(use.layer));
      return uses.length > 0 || Object.values(row.excluded).some((list) => list.length > 0)
        ? JSON.stringify({ kind: row.kind, value: row.value, source: row.source, uses, excluded: row.excluded }) : null;
    })
    .filter((entry): entry is string => entry !== null)
    .sort();

describe("random proof", () => {
  it("replaces one value by another, leaves every other value, and undoes", () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const rng = mulberry32(seed * 7919 + 13);
      const doc = makeDesign(seed);
      const { rows } = selectionValues(doc, parseId("page-1"), doc.manifest.pages[0]!.ordered_root_ids);
      const row = rows.find((candidate) => candidate.uses.length > 0);
      if (!row) continue;
      const result = replaceValue(doc, row.uses, { kind: "value", value: replacement(rng, row) });
      if (!result.ok) throw new Error(`seed ${seed}: replaceValue refused ${result.reason} for ${JSON.stringify(row.value)}`);
      const store = new DocumentStore({ document: structuredClone(doc) });
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: result.batch.operations });
      if (!made.ok) throw new Error(`seed ${seed}: batch refused: ${made.error.message}`);
      const changed = new Set(result.layers);
      const after = selectionValues(store.getDocument(), parseId("page-1"), doc.manifest.pages[0]!.ordered_root_ids).rows;
      // No changed place still shows the old value.
      for (const use of row.uses) {
        const still = after.some((candidate) => candidate.kind === row.kind
          && JSON.stringify(candidate.value) === JSON.stringify(row.value)
          && candidate.uses.some((other) => other.layer === use.layer && other.property === use.property && other.field === use.field));
        if (still) throw new Error(`seed ${seed}: place ${JSON.stringify(use)} still shows ${JSON.stringify(row.value)}`);
      }
      // Every other value of the design is as before.
      expect(signature(after, changed), `seed ${seed}`).toEqual(signature(rows, changed));
      const undone = store.undo();
      if (!undone.ok) throw new Error(`seed ${seed}: undo refused`);
      const restored = store.getDocument();
      // Undo gives the design back; the store's own revision and timestamp keep moving.
      expect({ pages: restored.manifest.pages, tokens: restored.tokens, styles: restored.styles, components: restored.components }, `seed ${seed}`)
        .toEqual({ pages: doc.manifest.pages, tokens: doc.tokens, styles: doc.styles, components: doc.components });
    }
  });

  it("replacing a value by itself changes nothing that is seen, for every v41 fixture", () => {
    const base = new URL("./__fixtures__/", import.meta.url);
    const files: string[] = [];
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("v41-")) continue;
      for (const file of readdirSync(new URL(entry.name + "/", base))) {
        if (file.endsWith(".json") && !file.endsWith(".lhproj")) files.push(`${entry.name}/${file}`);
      }
    }
    expect(files.length).toBeGreaterThan(10);
    const refusals: string[] = [];
    for (const file of files) {
      const raw = readFileSync(new URL(file, base), "utf8");
      // A design, or cases around one; anything else is an index of the set.
      const held = JSON.parse(raw) as { manifest?: unknown; document?: { manifest?: unknown } };
      if (!held.manifest && !held.document?.manifest) continue;
      const parsed = parseDocumentJson(held.manifest ? raw : JSON.stringify(held.document));
      if (!parsed.ok) throw new Error(`${file}: does not parse: ${parsed.error.message}`);
      const before = seenPages(parsed.value);
      for (const page of parsed.value.manifest.pages) {
        const { rows } = selectionValues(parsed.value, page.id, page.ordered_root_ids);
        for (const row of rows) {
          if (row.uses.length === 0) continue;
          const result = replaceValue(parsed.value, row.uses, { kind: "value", value: structuredClone(row.value) });
          if (!result.ok) {
            refusals.push(`${file} ${page.id.value} ${row.kind} ${JSON.stringify(row.value)}: ${result.reason}`);
            continue;
          }
          const store = new DocumentStore({ document: structuredClone(parsed.value) });
          const made = store.applyBatch({ expected_revision: store.getRevision(), operations: result.batch.operations });
          if (!made.ok) throw new Error(`${file} ${page.id.value}: batch refused: ${made.error.message}`);
          expect(seenPages(store.getDocument()), `${file} ${page.id.value} ${row.kind} ${JSON.stringify(row.value)}`)
            .toEqual(before);
        }
      }
    }
    expect(refusals, refusals.join("\n")).toEqual([]);
  });
});
