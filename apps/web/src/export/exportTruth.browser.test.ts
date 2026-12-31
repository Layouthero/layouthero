/**
 * @vitest-environment node
 *
 * Export truth: the HTML export puts every layer where the engine puts it, for designs that mix
 * everything at once. `plainLayoutExport.browser.test.ts` and `gridTracksExport.browser.test.ts`
 * prove one subject each; this file mixes them: free frames, rows, columns, wraps and grids nested
 * three deep; padding, gap, margins, alignment on both axes, space between, own order; fixed, hug,
 * fill, percent, smallest and largest sizes and line sizes; layers out of the flow and pinned
 * layers; hidden and rotated layers; strokes inside, centre and outside; and components with
 * instances of them. Texts are fixed-size only: letter widths are not the subject. Every visible
 * page layer is compared, relative to the outermost frame, engine against Chromium, 0.6 px (1.1 px
 * on the centre of a rotated layer).
 *
 * A difference is only a fault if the design validates (`validateStrict`), the engine really gives
 * the box, and the export's diagnostics do not say the thing is not carried over. For the
 * first failing design the smallest one that still fails is written out.
 *
 * Part 2: the same comparison for outer frames with width ranges, at widths on each side of a
 * limit. Part 3: React (rendered to static markup, as `controlStatesExport.real.browser.test.ts`
 * opens it) for the first designs of part 1. Tailwind needs a Tailwind CLI (`LH_TAILWIND`, as in
 * that file); without one it is not run and the answer says so.
 *
 * Part 4: the designs of `lookTruth.fixture.ts`, which are made with the editor's own commands and carry
 * what the others leave out (tokens on gaps, saved styles, modes, variants, slots, Fill in a free frame).
 * Each outer frame alone, made to fill the window, at its own width and, with width ranges, in a wide window.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  analyzeNodeLayoutDiagnostics,
  BUNDLED_FACES,
  fromJson,
  mainLayerHidden,
  paddingWithStrokeRoom,
  parseId,
  toJson,
  validateStrict,
  type Alignment,
  type Component,
  type Document,
  type GridTrack,
  type Layout,
  type Node,
  type SizeMode,
} from "@layouthero/core";
import { exportHtml, exportReact, reactRootComponentNames } from "@layouthero/export";
import { randomDocument } from "../canvas/lookTruth.fixture.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath, type Box } from "./layoutBoxes.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fontDir = path.join(repoDir, "benchmarks/native/text/fonts");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const TOLERANCE = 0.6;
const ROTATED_TOLERANCE = 1.1;
const KEYS = ["x", "y", "width", "height"] as const;

function seeded(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
    pick: <T,>(...items: T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}
type Random = ReturnType<typeof seeded>;

const pad = (all: number) => ({ top: all, right: all, bottom: all, left: all });
const padSides = (random: Random) => ({
  top: random.pick(0, 0, 4, 8),
  right: random.pick(0, 0, 4, 8),
  bottom: random.pick(0, 0, 4, 8),
  left: random.pick(0, 0, 4, 8),
});
const geom = (width: number, height: number, rotation = 0, x = 0, y = 0) => ({ x, y, width, height, rotation });
const WORDS = ["grid", "a", "track", "of", "columns", "wraps", "here", "box"];
const textBody = (random: Random) => ({
  characters: Array.from({ length: random.int(1, 5) }, () => random.pick(...WORDS)).join(" "),
  font_size: 14,
  line_height: 18,
  font_id: "inter-regular-4.0",
});
const strokeOf = (random: Random, id: string) => ({
  id: `${id}s`,
  visible: true,
  thickness: random.pick(1, 2, 4),
  align: random.pick("inner", "center", "outer"),
  cap: "butt" as const,
  join: "miter" as const,
  dash: [],
  color: { r: 0, g: 0, b: 0, a: 1 },
});
const track = (random: Random): GridTrack => {
  const kind = random.pick("fr", "px", "auto", "hug");
  if (kind === "px") return { kind, value: random.pick(20, 60, 120) };
  if (kind === "fr") return random.chance(0.7) ? { kind } : { kind, value: random.pick(2, 0.5) };
  return { kind };
};

interface Built {
  nodes: Node[];
  components: Component[];
}

function placeProps(random: Random, parent: Node | undefined, columns: number, depth: number): Partial<Node> {
  const over: Partial<Node> = {};
  if (parent && parent.layout.kind !== "none" && random.chance(0.14)) {
    // Out of the flow, pinned to the parent's border box. A fill axis needs a stretch anchor.
    const anchor = (): Record<string, number | string> => {
      if (random.chance(0.25)) return { kind: "stretch", start: random.pick(0, 4), end: random.pick(0, 4) };
      return { kind: random.pick("start", "end", "center"), offset: random.pick(0, 3, 8) };
    };
    const x = anchor();
    const y = anchor();
    over.placement = { x, y } as Node["placement"];
    over.size_mode = [x.kind === "stretch" ? "fill" : "fixed", y.kind === "stretch" ? "fill" : "fixed"] as [SizeMode, SizeMode];
  }
  if (!over.placement && parent && parent.layout.kind === "grid" && columns > 1 && random.chance(0.3)) {
    over.grid_span = { columns: random.int(2, columns) };
  }
  if (!over.placement && parent && parent.layout.kind === "grid" && random.chance(0.2)) {
    over.grid_cell = { column: random.int(1, columns), row: random.int(1, 2), justify: random.pick("start", "center", "end"), align: random.pick("start", "center", "end") } as Node["grid_cell"];
  }
  if (random.chance(0.25)) over.margin = { [random.pick("top", "bottom")]: random.pick(-3, 5, 10), [random.pick("left", "right")]: random.pick(-2, 4, 9) };
  if (random.chance(0.3)) over.align_self = random.pick("start", "center", "end");
  if (random.chance(0.2)) over.stack_order = random.pick(-2, -1, 1, 2);
  if (random.chance(0.14) && parent && parent.layout.kind !== "none") {
    const axis = random.pick("width", "height") as "width" | "height";
    if (parent.size_mode[axis === "width" ? 0 : 1] === "fixed") over.size_rel = { [axis]: { percent: random.pick(20, 50, 80), of: "parent" } } as Node["size_rel"];
  }
  if (random.chance(0.08)) over.visible = false;
  if (random.chance(0.22)) over.surface = { strokes: [strokeOf(random, "n")] } as unknown as Node["surface"];
  return over;
}

/** In a free frame, children stand where their geometry says: fixed size, an offset, no flow props. */
function freeProps(random: Random, leaf: boolean): Partial<Node> {
  const over: Partial<Node> = { size_mode: ["fixed", "fixed"] as [SizeMode, SizeMode] };
  if (random.chance(0.08)) over.visible = false;
  if (leaf && random.chance(0.1)) over.geometry = geom(40, 20, random.pick(15, 30, 45, 90, -30));
  if (random.chance(0.22)) over.surface = { strokes: [strokeOf(random, "n")] } as unknown as Node["surface"];
  return over;
}

function leaf(random: Random, id: string, parent: Node | undefined, columns: number): Node[] {
  const text = random.chance(0.3);
  const free = parent?.layout.kind === "none";
  const over: Partial<Node> = {
    geometry: geom(random.pick(24, 40, 60, 90), random.pick(12, 20, 32)),
    ...(text ? { kind: "text" as const, text: textBody(random) } : {}),
    ...(free ? freeProps(random, true) : placeProps(random, parent, columns, 0)),
  };
  // A text is fixed-size only, so letter widths are not the subject (a stretch axis keeps fill).
  if (text && !over.placement) over.size_mode = ["fixed", "fixed"];
  const node = boxNode(id, parent?.id.value ?? null, [], over);
  if (over.geometry) node.geometry = { ...node.geometry, ...over.geometry, width: over.geometry.width, height: over.geometry.height };
  if (free) node.geometry = { ...node.geometry, x: random.pick(0, 20, 60, 120), y: random.pick(0, 20, 60, 120) };
  return [node];
}

function frameLayout(random: Random, columns: number): Layout {
  const kind = random.pick("row", "column", "wrap", "grid", "none");
  const align = random.pick<Alignment>("start", "center", "end", "justify");
  const base = {
    gap: random.pick(0, 4, 8),
    padding: random.chance(0.5) ? pad(random.pick(0, 4, 8)) : padSides(random),
    align,
    ...(random.chance(0.3) ? { distribute: random.pick("start", "center", "end", "between", "around", "evenly") } : {}),
    ...(random.chance(0.15) ? { reverse: true } : {}),
    ...(random.chance(0.2) ? { strokes_take_space: true } : {}),
  };
  if (kind === "grid") {
    return {
      kind,
      columns,
      row_gap: random.pick(0, 4, 6),
      ...base,
      ...(random.chance(0.6) ? { column_tracks: Array.from({ length: columns }, () => track(random)) } : {}),
      ...(random.chance(0.4) ? { row_tracks: Array.from({ length: random.int(1, 2) }, () => track(random)) } : {}),
    } as unknown as Layout;
  }
  if (kind === "wrap") {
    return { kind, row_gap: random.pick(0, 3, 6), ...base, ...(random.chance(0.4) ? { align_content: random.pick("start", "center", "end", "between", "around", "evenly") } : {}) } as unknown as Layout;
  }
  if (kind === "none") return { kind: "none" };
  return { kind, ...base } as unknown as Layout;
}

/** One subtree, nested at most three deep. Returns its nodes, the first being the subtree root. */
function subtree(random: Random, id: string, parent: Node | undefined, depth: number, components: Component[]): Node[] {
  if (depth >= 3 || random.chance(0.45)) return leaf(random, id, parent, parent?.layout.kind === "grid" ? (parent.layout as { columns: number }).columns : 1);
  const columns = random.int(1, 4);
  const layout = frameLayout(random, columns);
  const widthMode: SizeMode = random.pick("fixed", "fixed", "hug", "fill");
  const heightMode: SizeMode = random.pick("fixed", "fixed", "hug", "fill");
  const childCount = random.int(1, 5);
  const kids: Node[] = [];
  const childIds: string[] = [];
  const self = boxNode(id, parent?.id.value ?? null, [], {
    kind: "frame",
    layout,
    size_mode: [widthMode, heightMode],
    geometry: geom(random.pick(60, 120, 200, 320), random.pick(40, 80, 140, 240)),
    min: [random.chance(0.12) ? random.pick(30, 60) : 0, random.chance(0.1) ? 12 : 0],
    max: [random.chance(0.1) ? random.pick(120, 200) : 4000, random.chance(0.1) ? 100 : 4000],
  });
  for (let i = 0; i < childCount; i += 1) {
    const childId = `${id}c${i}`;
    // A component instance sometimes stands where a subtree would.
    if (components.length > 0 && random.chance(0.18)) {
      const comp = random.pick(...components);
      const inst = boxNode(childId, id, [], {
        kind: "instance",
        component_ref: parseId(comp.id.value),
        geometry: geom(random.pick(60, 120, 180), random.pick(30, 60, 100)),
        size_mode: random.chance(0.4) ? ["fixed", "fixed"] : ["fill", "fixed"] as [SizeMode, SizeMode],
        ...(random.chance(0.3) ? { own_size: [true, random.chance(0.5)] as [boolean, boolean] } : {}),
        ...(layout.kind === "none" ? freeProps(random, false) : placeProps(random, self, columns, depth + 1)),
      });
      kids.push(inst);
      childIds.push(childId);
      continue;
    }
    const built = subtree(random, childId, self, depth + 1, components);
    kids.push(...built);
    childIds.push(built[0]!.id.value);
  }
  self.children = childIds.map(parseId);
  if (parent?.layout.kind === "none") {
    const extra = freeProps(random, false);
    Object.assign(self, extra);
    self.geometry = { ...self.geometry, x: random.pick(0, 20, 60, 120), y: random.pick(0, 20, 60, 120) };
  } else {
    const extra = placeProps(random, parent, parent?.layout.kind === "grid" ? (parent.layout as { columns: number }).columns : 1, depth);
    Object.assign(self, extra);
  }
  return [self, ...kids];
}

/** One or two small components, one holding an instance of the other and a slot. */
function makeComponents(random: Random): Component[] {
  const leafIn = (id: string, parent: string, text: boolean): Node =>
    boxNode(id, parent, [], text
      ? { kind: "text", size_mode: ["fixed", "fixed"], geometry: geom(80, 20), text: textBody(random) }
      : { geometry: geom(40, 24) });
  const chip: Component = {
    id: parseId("chip"), name: "chip", group: "g",
    root_node_id: parseId("chip-root"),
    nodes: [
      boxNode("chip-root", null, ["chip-label", "chip-mark"], {
        layout: { kind: "row", gap: 6, padding: pad(6), align: "start" },
        geometry: geom(120, 36),
      }),
      leafIn("chip-label", "chip-root", true),
      leafIn("chip-mark", "chip-root", false),
    ],
    overrides_whitelist: ["chip-label.text.characters", "chip-mark.visible"],
    variant_axes: [], variants: [],
  } as unknown as Component;
  const card: Component = {
    id: parseId("card"), name: "card", group: "g",
    root_node_id: parseId("card-root"),
    nodes: [
      boxNode("card-root", null, ["card-title", "card-slot", "card-chip"], {
        layout: { kind: "column", gap: 6, padding: pad(8), align: "start" },
        geometry: geom(180, 120),
      }),
      leafIn("card-title", "card-root", true),
      boxNode("card-slot", "card-root", ["card-slot-fallback"], { layout: { kind: "row", gap: 4, padding: pad(4), align: "start" }, geometry: geom(120, 30) }),
      boxNode("card-slot-fallback", "card-slot", [], { geometry: geom(30, 20) }),
      boxNode("card-chip", "card-root", [], { kind: "instance", component_ref: parseId("chip"), geometry: geom(120, 36) }),
    ],
    overrides_whitelist: ["card-title.text.characters"],
    slots: [{ id: "slot1", name: "Body", node_id: parseId("card-slot"), allowed_kinds: ["rect", "text", "frame", "instance"] }],
    variant_axes: [], variants: [],
  } as unknown as Component;
  return random.chance(0.5) ? [chip, card] : [chip];
}

function scenario(seed: number): Document {
  const random = seeded(seed);
  const components = random.chance(0.35) ? makeComponents(random) : [];
  const rootLayout = frameLayout(random, random.int(2, 4));
  const root = boxNode("root", null, [], {
    kind: "frame",
    layout: rootLayout,
    size_mode: ["fixed", "fixed"],
    geometry: geom(random.pick(360, 480, 600, 720), random.pick(260, 360, 480)),
  });
  const count = random.int(2, 7);
  const nodes: Node[] = [root];
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const built = subtree(random, `r${i}`, root, 1, components);
    nodes.push(...built);
    ids.push(built[0]!.id.value);
    // A slot fill for a card instance, and a changed text or hidden part on any instance.
    const first = built[0]!;
    if (first.kind === "instance" && first.component_ref?.value === "card" && random.chance(0.6)) {
      const fill = boxNode(`${first.id.value}fill`, first.id.value, [], { geometry: geom(50, 22), slot: "slot1" });
      nodes.push(fill);
      first.children = [fill.id];
    }
    if (first.kind === "instance" && random.chance(0.5)) {
      const ref = first.component_ref!.value;
      first.overrides = ref === "chip"
        ? { ...(random.chance(0.5) ? { "chip-label.text.characters": "New words" } : {}), ...(random.chance(0.5) ? { "chip-mark.visible": false } : {}) }
        : { "card-title.text.characters": "Changed" };
    }
  }
  root.children = ids.map(parseId);
  // Nothing fills a frame that follows its content.
  const byId = new Map(nodes.map((n) => [n.id.value, n]));
  for (const node of nodes) {
    const parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    if (!parent) continue;
    const stretched = (axis: number) => node.placement?.[axis === 0 ? "x" : "y"].kind === "stretch";
    node.size_mode = node.size_mode.map((mode, axis) => (mode === "fill" && !stretched(axis) && parent.size_mode[axis] === "hug" ? (node.kind === "text" ? "hug" : "fixed") : mode)) as [SizeMode, SizeMode];
  }
  const document = boxDocument(nodes);
  document.components = components;
  return document;
}

const fontsCss = `<style>${BUNDLED_FACES.filter(({ file }) => file.startsWith("Inter"))
  .map(({ family, weight, file }) => `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/ttf;base64,${fs.readFileSync(path.join(fontDir, file)).toString("base64")})}`)
  .join("")}</style>`;

let renderer: Awaited<ReturnType<typeof openCanvasRenderer>>;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
}, 120_000);
afterAll(() => renderer?.dispose());

function engineBoxes(document: Document, width?: number): Record<string, Box> {
  const root = document.manifest.pages[0]!.nodes[0]!;
  const scene = renderer.projectShapes(document, width ?? root.geometry.width, root.geometry.height);
  const origin = scene.nodes.find((n) => n.id === root.id.value)!;
  return Object.fromEntries(scene.nodes.map((n) => [n.id, { x: n.x - origin.x, y: n.y - origin.y, width: n.width, height: n.height }]));
}

/** Exported boxes by `.lh-id-`, relative to the outermost frame; null for a layer with no box. */
async function exportedBoxes(page: Page, document: Document, ids: string[], width?: number, outermost = "root"): Promise<Record<string, Box | null>> {
  const result = exportHtml(document, { format: "html" });
  const html = result.files.find((file) => file.path.endsWith(".html"))!.content;
  if (width) await page.setViewportSize({ width, height: 900 });
  await page.setContent(html.replace("</head>", `<style>body{margin:0}</style>${fontsCss}</head>`));
  return page.evaluate(async ({ wanted, outermost }) => {
    await window.document.fonts.ready;
    const originEl = window.document.querySelector(`.lh-id-${outermost}`)!;
    const origin = originEl.getBoundingClientRect();
    const out: Record<string, Box | null> = {};
    for (const id of wanted) {
      const el = window.document.querySelector(`.lh-id-${id}`);
      if (!el) {
        out[id] = null;
        continue;
      }
      const r = el.getBoundingClientRect();
      out[id] = { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height };
    }
    return out;
  }, { wanted: ids, outermost });
}

interface Failure {
  seed: number;
  id: string;
  engine: Box;
  exported: Box | null;
  detail: string;
}

/** Layers a width override hides at this width: an engine box and no browser box. */
function hiddenAtWidth(document: Document, width: number): Set<string> {
  const ranges = new Map((document.manifest.breakpoints ?? []).map((r) => [r.id.value, r]));
  const hidden = new Set<string>();
  for (const node of document.manifest.pages[0]!.nodes) {
    for (const override of node.width_overrides ?? []) {
      if (override.set.visible === false && override.range_ids.some((id) => {
        const range = ranges.get(id.value)!;
        return width >= range.min_width && (range.max_width === null || width < range.max_width);
      })) hidden.add(node.id.value);
    }
  }
  return hidden;
}

/** Layers that are not drawn at this width, with all that is in them: hidden there, by an instance, or by their main layer. */
function notDrawn(document: Document, ids: string[], width: number): Set<string> {
  const out = hiddenAtWidth(document, width);
  const nodes = document.manifest.pages[0]!.nodes;
  for (const node of nodes) {
    if (node.overrides?.visible === false || mainLayerHidden(document, node) || (node.parent_id && out.has(node.parent_id.value))) out.add(node.id.value);
  }
  for (let grown = -1; grown !== out.size; ) {
    grown = out.size;
    for (const node of nodes) if (node.parent_id && out.has(node.parent_id.value)) out.add(node.id.value);
  }
  for (const id of ids) if (out.has(id.split("__")[0]!)) out.add(id);
  return out;
}

/** One outer frame alone on the page, filling the window, so that its width ranges follow the window in the export too. */
function aloneInWindow(document: Document, topId: string): Document | null {
  const page = document.manifest.pages[0]!;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const top = byId.get(topId)!;
  if (top.kind !== "frame" || !top.visible) return null;
  const keep = new Set<string>();
  const take = (id: string): void => {
    keep.add(id);
    for (const child of byId.get(id)?.children ?? []) take(child.value);
  };
  take(topId);
  const alone: Node = { ...top, geometry: { ...top.geometry, x: 0, y: 0 }, size_mode: ["fill", top.size_mode[1]] };
  const nodes = [alone, ...page.nodes.filter((node) => keep.has(node.id.value) && node !== top)];
  return { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes, ordered_root_ids: [top.id] }] } };
}

/** The first layer whose box differs; rotated layers and what is in them are compared by centre only. */
function firstDifference(document: Document, engine: Record<string, Box>, exported: Record<string, Box | null>, noted: Set<string>, skip: Set<string> = new Set()): Failure | null {
  const nodes = new Map(document.manifest.pages[0]!.nodes.map((n) => [n.id.value, n]));
  const hiddenTree = new Set<string>();
  for (const node of nodes.values()) {
    let cursor: Node | undefined = node;
    while (cursor) {
      if (!cursor.visible) {
        hiddenTree.add(node.id.value);
        break;
      }
      cursor = cursor.parent_id ? nodes.get(cursor.parent_id.value) : undefined;
    }
  }
  /** The box of a turned layer, or of one in it, is another in a browser, which gives the box around it. */
  const turned = (id: string): boolean => {
    for (let node = nodes.get(id.split("__")[0]!); node; node = node.parent_id ? nodes.get(node.parent_id.value) : undefined) {
      if (node.geometry.rotation !== 0) return true;
    }
    return false;
  };
  for (const [id, box] of Object.entries(engine)) {
    if (skip.has(id)) continue;
    // Expanded instance layers carry their instance id before `__`; a hidden instance hides them too.
    if ([...hiddenTree].some((hidden) => id === hidden || id.startsWith(`${hidden}__`))) continue;
    if (noted.has(id)) continue; // the export said this is not carried over
    const got = exported[id];
    if (!got) return { seed: -1, id, engine: box, exported: null, detail: `${id}: no box in the export` };
    if (turned(id)) {
      const dcx = Math.abs(got.x + got.width / 2 - (box.x + box.width / 2));
      const dcy = Math.abs(got.y + got.height / 2 - (box.y + box.height / 2));
      if (dcx > ROTATED_TOLERANCE || dcy > ROTATED_TOLERANCE) {
        return { seed: -1, id, engine: box, exported: got, detail: `${id}: centre engine (${(box.x + box.width / 2).toFixed(2)}, ${(box.y + box.height / 2).toFixed(2)}) page (${(got.x + got.width / 2).toFixed(2)}, ${(got.y + got.height / 2).toFixed(2)})` };
      }
      continue;
    }
    const off = KEYS.filter((key) => Math.abs(got[key] - box[key]) > TOLERANCE);
    if (off.length > 0) {
      return { seed: -1, id, engine: box, exported: got, detail: `${id}: ${off.map((key) => `${key} engine ${box[key].toFixed(2)} page ${got[key].toFixed(2)}`).join(", ")}` };
    }
  }
  return null;
}

/** Whether a layer, or the main layer of an instance, is smaller than the padding it must hold, or the editor warns that it can vanish: no answer, not compared. */
function hasNoAnswer(document: Document, engine: Record<string, Box>): boolean {
  const mains = new Map(document.components.map((component) => [component.id.value, component.nodes.find((node) => node.id.value === component.root_node_id.value)!]));
  return document.manifest.pages[0]!.nodes.some((node) => {
    const box = engine[node.id.value];
    const layout = (node.component_ref ? mains.get(node.component_ref.value) : undefined)?.layout ?? node.layout;
    if (!box || layout.kind === "none") return false;
    const inside = paddingWithStrokeRoom(layout, node);
    return box.width < inside.left + inside.right || box.height < inside.top + inside.bottom;
  }) || document.manifest.pages[0]!.nodes.some((node) => analyzeNodeLayoutDiagnostics(document, "pg", node.id.value).some(({ code }) => code === "FILL_IN_HUG_PARENT"));
}

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

/** Whether this one layer still differs, engine against the export. */
async function differsFor(page: Page, document: Document, id: string): Promise<boolean> {
  if (!validateStrict(document).ok) return false;
  const engine = engineBoxes(document);
  const box = engine[id];
  if (!box) return false;
  const node = document.manifest.pages[0]!.nodes.find((n) => n.id.value === id);
  if (node && !node.visible) return false;
  const exported = (await exportedBoxes(page, document, [id]))[id];
  if (!exported) return true;
  if (node?.geometry.rotation) {
    return Math.abs(exported.x + exported.width / 2 - (box.x + box.width / 2)) > ROTATED_TOLERANCE || Math.abs(exported.y + exported.height / 2 - (box.y + box.height / 2)) > ROTATED_TOLERANCE;
  }
  return KEYS.some((key) => Math.abs(exported[key] - box[key]) > TOLERANCE);
}

/** Drop layers, then fields, as long as this layer still differs. The smallest design that still fails. */
async function shrink(page: Page, document: Document, id: string): Promise<Document> {
  let current = fromJson(toJson(document)) as Document;
  const pageNodes = () => current.manifest.pages[0]!.nodes;
  const ancestors = (): Node[] => {
    const byId = new Map(pageNodes().map((n) => [n.id.value, n]));
    const chain: Node[] = [];
    let cursor = byId.get(id);
    while (cursor) {
      chain.unshift(cursor);
      cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
    }
    return chain;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of [...pageNodes()]) {
      if (ancestors().some((a) => a.id.value === node.id.value)) continue;
      const trial = fromJson(toJson(current)) as Document;
      const drop = new Set<string>();
      const walk = (n: Node) => {
        drop.add(n.id.value);
        for (const childId of n.children) {
          const child = trial.manifest.pages[0]!.nodes.find((x) => x.id.value === childId.value);
          if (child) walk(child);
        }
      };
      walk(trial.manifest.pages[0]!.nodes.find((x) => x.id.value === node.id.value)!);
      trial.manifest.pages[0]!.nodes = trial.manifest.pages[0]!.nodes.filter((x) => !drop.has(x.id.value));
      for (const parent of trial.manifest.pages[0]!.nodes) parent.children = parent.children.filter((c) => !drop.has(c.value));
      trial.manifest.pages[0]!.ordered_root_ids = trial.manifest.pages[0]!.ordered_root_ids.filter((r) => !drop.has(r.value));
      if (await differsFor(page, trial, id)) {
        current = trial;
        changed = true;
        break;
      }
    }
  }
  const resets: Array<(node: Node) => void> = [
    (n) => delete n.placement,
    (n) => delete n.margin,
    (n) => delete n.align_self,
    (n) => delete n.stack_order,
    (n) => delete n.grid_span,
    (n) => delete n.grid_cell,
    (n) => delete n.size_rel,
    (n) => delete n.surface,
    (n) => (n.visible = true),
    (n) => (n.size_mode = ["fixed", "fixed"]),
    (n) => ((n.min = [0, 0]), (n.max = [4000, 4000])),
    (n) => (n.geometry = { ...n.geometry, rotation: 0 }),
    (n) => {
      if (n.layout.kind !== "none") {
        const layout = n.layout as unknown as Record<string, unknown>;
        layout.gap = 0;
        if ("row_gap" in layout) layout.row_gap = 0;
        layout.padding = pad(0);
        delete layout.distribute;
        delete layout.reverse;
        delete layout.align_content;
        delete layout.strokes_take_space;
        delete layout.column_tracks;
        delete layout.row_tracks;
      }
    },
  ];
  for (const reset of resets) {
    for (const node of ancestors()) {
      const trial = fromJson(toJson(current)) as Document;
      const target = trial.manifest.pages[0]!.nodes.find((x) => x.id.value === node.id.value)!;
      reset(target);
      if (await differsFor(page, trial, id)) current = trial;
    }
  }
  return current;
}

withWasm("export truth: mixed designs", () => {
  /** Each layer of the design, where the engine and the page differ. */
  async function differences(document: Document): Promise<string[]> {
    expect(validateStrict(document).ok).toBe(true);
    const engine = engineBoxes(document);
    const page = await browser!.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      const exported = await exportedBoxes(page, document, Object.keys(engine));
      return Object.entries(engine).flatMap(([id, box]) => (!KEYS.every((key) => Math.abs((exported[id]?.[key] ?? NaN) - box[key]) <= TOLERANCE) ? [`${id} ${JSON.stringify(box)} ${JSON.stringify(exported[id])}`] : []));
    } finally {
      await page.close();
    }
  }
  const flow = (kind: "row" | "column") => ({ kind, gap: 0, padding: pad(0), align: "start" }) as unknown as Layout;
  const equalColumns = { kind: "grid", columns: 4, gap: 0, row_gap: 0, padding: pad(0), align: "start" } as unknown as Layout;

  it("a layer pinned to the middle stays there in a parent that turns out smaller than it", async () => {
    const pinned = (id: string, parent: string) =>
      boxNode(id, parent, [], { geometry: geom(90, 32), placement: { x: { kind: "center", offset: 8 }, y: { kind: "center", offset: 0 } } as Node["placement"] });
    // Stored at 200 x 140, each parent is drawn smaller: it fills, follows its content, is a percent, or a grid stretches it.
    const parent = (id: string, inside: string, over: Partial<Node>) => boxNode(id, inside, [`${id}-pin`], { layout: flow("row"), geometry: geom(200, 140), ...over });
    const narrow = (id: string, layout: Layout, x: number) => boxNode(id, "root", [`${id}-in`], { layout, geometry: geom(60, 20, 0, x, 40) });
    expect(await differences(boxDocument([
      boxNode("root", null, ["a", "b", "c", "d"], { geometry: geom(720, 260) }),
      narrow("a", flow("column"), 40), parent("a-in", "a", { size_mode: ["fill", "fill"] }), pinned("a-in-pin", "a-in"),
      narrow("b", flow("column"), 200), parent("b-in", "b", { size_mode: ["hug", "hug"] }), pinned("b-in-pin", "b-in"),
      narrow("c", flow("column"), 360), parent("c-in", "c", { size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 50, of: "parent" } } }), pinned("c-in-pin", "c-in"),
      narrow("d", { ...equalColumns, align: "justify", columns: 2 } as Layout, 520), parent("d-in", "d", {}), pinned("d-in-pin", "d-in"),
    ]))).toEqual([]);
  });

  it("a grid that hugs its equal columns is as wide as they are in a narrower parent", async () => {
    const grid = (id: string, parent: string, over: Partial<Node> = {}) => [
      boxNode(id, parent, [`${id}-one`], { layout: equalColumns, size_mode: ["hug", "hug"], geometry: geom(240, 20), ...over }),
      boxNode(`${id}-one`, id, [], { geometry: geom(60, 20) }),
    ];
    const narrow = (id: string, layout: Layout, x: number) => boxNode(id, "root", [`${id}-in`], { layout, geometry: geom(60, 40, 0, x, 0) });
    const at = (kind: "start" | "end") => ({ x: { kind, offset: 4 }, y: { kind: "start", offset: 0 } }) as Node["placement"];
    expect(await differences(boxDocument([
      boxNode("root", null, ["a", "b", "c", "d", "e"], { geometry: geom(720, 260) }),
      narrow("a", flow("column"), 0), ...grid("a-in", "a"),
      narrow("b", flow("row"), 100), ...grid("b-in", "b"),
      narrow("c", { kind: "none" }, 200), ...grid("c-in", "c"),
      narrow("d", flow("column"), 300), ...grid("d-in", "d", { placement: at("start") }),
      narrow("e", flow("column"), 400), ...grid("e-in", "e", { placement: at("end") }),
    ]))).toEqual([]);
  });

  it("puts every visible layer of 150 mixed designs where the engine does", async () => {
    const page = await browser!.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      const failures: Failure[] = [];
      let compared = 0;
      let layers = 0;
      let invalid = 0;
      let skipped = 0;
      for (let seed = 100_000; seed < 100_150; seed += 1) {
        const document = scenario(seed);
        if (!validateStrict(document).ok) {
          invalid += 1;
          continue;
        }
        const engine = engineBoxes(document);
        if (hasNoAnswer(document, engine)) {
          skipped += 1;
          continue;
        }
        const noted = new Set(exportHtml(document, { format: "html" }).diagnostics.filter((d) => d.nodeId).map((d) => d.nodeId!.value));
        const exported = await exportedBoxes(page, document, Object.keys(engine));
        layers += Object.keys(engine).length;
        compared += 1;
        const found = firstDifference(document, engine, exported, noted);
        if (found) failures.push({ ...found, seed });
      }
      console.log(`part 1: ${compared} designs compared (${invalid} invalid, ${skipped} no-answer), ${layers} layers, ${failures.length} failing`);
      for (const f of failures) console.log(`  seed ${f.seed} ${f.detail}`);
      if (failures[0]) console.log(`smallest: ${toJson(await shrink(page, scenario(failures[0].seed), failures[0].id))}`);
      expect(failures.map((f) => `seed ${f.seed} ${f.detail}`), `${failures.length} failures`).toEqual([]);
      expect(compared).toBeGreaterThan(100);
    } finally {
      await page.close();
    }
  }, 300_000);


  it("puts every visible layer of 60 width-range designs on both sides of a limit", async () => {
    const page = await browser!.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      const failures: Failure[] = [];
      let compared = 0;
      let layers = 0;
      for (let seed = 200_000; seed < 200_060; seed += 1) {
        const document = widthScenario(seed);
        if (!validateStrict(document).ok) continue;
        for (const width of [550, 650]) {
          const engine = engineBoxes(document, width);
          const exported = await exportedBoxes(page, document, Object.keys(engine), width);
          layers += Object.keys(engine).length;
          compared += 1;
          const found = firstDifference(document, engine, exported, new Set(), hiddenAtWidth(document, width));
          if (found) failures.push({ ...found, seed: seed * 10 + width });
        }
      }
      console.log(`part 2: ${compared} width measurements, ${layers} layers, ${failures.length} failing`);
      for (const f of failures) console.log(`  ${f.seed} ${f.detail}`);
      expect(failures.map((f) => `${f.seed} ${f.detail}`)).toEqual([]);
    } finally {
      await page.close();
    }
  }, 300_000);

  it("puts every layer of 40 designs made with the editor's commands where the engine does", async () => {
    const page = await browser!.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      const failures: string[] = [];
      let compared = 0;
      let wide = 0;
      let layers = 0;
      for (let seed = 1; seed <= 40; seed += 1) {
        const whole = randomDocument(seed).store.getDocument() as Document;
        for (const top of whole.manifest.pages[0]!.ordered_root_ids) {
          const document = aloneInWindow(whole, top.value);
          if (!document) continue;
          const valid = validateStrict(document);
          expect(valid.ok, `seed ${seed} ${top.value}`).toBe(true);
          const result = exportHtml(document, { format: "html" });
          const noted = new Set(result.diagnostics.filter((d) => d.nodeId).map((d) => d.nodeId!.value));
          // Where no width range changes a thing, the exported page is as large as it is drawn, in every window.
          const follows = result.files.some((file) => file.content.includes(".lh-document { width: 100%; }"));
          if (follows) wide += 1;
          for (const width of [Math.round(document.manifest.pages[0]!.nodes[0]!.geometry.width), ...(follows ? [1000] : [])]) {
            const engine = engineBoxes(document, width);
            const exported = await exportedBoxes(page, document, Object.keys(engine), width, top.value);
            compared += 1;
            layers += Object.keys(engine).length;
            const found = firstDifference(document, engine, exported, noted, notDrawn(document, Object.keys(engine), width));
            if (found) failures.push(`seed ${seed} ${top.value} at ${width}: ${found.detail}`);
          }
        }
      }
      console.log(`part 4: ${compared} width measurements, ${layers} layers, ${failures.length} failing`);
      expect(failures).toEqual([]);
      expect(compared).toBeGreaterThan(300);
      expect(wide).toBeGreaterThan(20);
    } finally {
      await page.close();
    }
  }, 300_000);

  it("puts the first 30 designs where the engine does in the React export", async () => {
    const page = await browser!.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      const failures: Failure[] = [];
      let compared = 0;
      for (let seed = 100_000; seed < 100_030; seed += 1) {
        const document = scenario(seed);
        if (!validateStrict(document).ok) continue;
        const engine = engineBoxes(document);
        if (hasNoAnswer(document, engine)) continue;
        const { files } = exportReact(document, { format: "react" });
        const read = (end: string) => files.filter((file) => file.path.endsWith(end)).map((file) => file.content).join("\n");
        const code = read(".tsx").replace(/^import .*$/gm, "").replace(/^export const TokenContext.*$/gm, "").replace(/^export const /gm, "const ");
        const roots = new Function("React", `${code}\nreturn [${reactRootComponentNames(document).join(", ")}];`)(React) as React.FC[];
        const html = `<!doctype html><head><style>body{margin:0}${read(".css")}</style>${fontsCss}</head>${roots.map((Root) => renderToStaticMarkup(React.createElement(Root))).join("")}`;
        await page.setContent(html);
        const exported = await page.evaluate(async (ids: string[]) => {
          await window.document.fonts.ready;
          const origin = window.document.querySelector(".lh-id-root")!.getBoundingClientRect();
          const out: Record<string, Box | null> = {};
          for (const id of ids) {
            const el = window.document.querySelector(`.lh-id-${id}`);
            if (!el) {
              out[id] = null;
              continue;
            }
            const r = el.getBoundingClientRect();
            out[id] = { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height };
          }
          return out;
        }, Object.keys(engine));
        compared += 1;
        const found = firstDifference(document, engine, exported, new Set());
        if (found) failures.push({ ...found, seed });
      }
      console.log(`part 3 (React): ${compared} designs, ${failures.length} failing`);
      for (const f of failures) console.log(`  seed ${f.seed} ${f.detail}`);
      expect(failures.map((f) => `seed ${f.seed} ${f.detail}`), `${failures.length} failures`).toEqual([]);
    } finally {
      await page.close();
    }
  }, 300_000);
});

/** Outer frame with width ranges: the root layout and children change across the 600 px limit. */
function widthScenario(seed: number): Document {
  const random = seeded(seed);
  const phone = parseId("phone");
  const tablet = parseId("tablet");
  const ids = ["a", "b", "c", "d", "pin"];
  const document = boxDocument([
    boxNode("root", null, ids, {
      size_mode: ["fill", "hug"],
      layout: { kind: "grid", columns: random.int(2, 3), gap: random.pick(4, 10), row_gap: 6, padding: pad(5), align: "start" },
    }),
    ...ids.map((id) =>
      boxNode(id, "root", [], id === "pin"
        ? { size_mode: ["fixed", "fixed"], geometry: geom(50, 30), placement: { x: { kind: "end", offset: 3 }, y: { kind: "start", offset: 3 } } }
        : { size_mode: ["fill", "fixed"], geometry: geom(80, 30) }),
    ),
  ]);
  document.manifest.breakpoints = [
    { id: phone, name: "Phone", min_width: 0, max_width: 600 },
    { id: tablet, name: "Tablet", min_width: 600, max_width: 900 },
  ];
  const [root, a, b, c, d, pin] = document.manifest.pages[0]!.nodes as Node[];
  root.width_overrides = [
    { range_ids: [phone], set: { layout: { kind: "column", gap: 3, padding: pad(5), align: "start" } } },
    { range_ids: [tablet], set: { layout: { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: pad(5), align: "start" } } },
  ];
  a.width_overrides = [{ range_ids: [tablet], set: { grid_span: { columns: 2 }, size: { height: 44 } } }];
  b.width_overrides = [{ range_ids: [tablet], set: { visible: false } }];
  c.width_overrides = [{ range_ids: [phone], set: { size_mode: ["fixed", "fixed"], size: { width: 77 } } }];
  d.width_overrides = [{ range_ids: [phone], set: { min: [0, 30] } }];
  pin.width_overrides = [{ range_ids: [phone], set: { placement: null } }];
  return document;
}
