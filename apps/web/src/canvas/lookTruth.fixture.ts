// Random documents made with the operations of the store, the edit as the editor applies it, and the look
// as the engine draws it. Used by `lookTruth.wasm.test.ts` and `undoTruth.wasm.test.ts`.
import { sceneBoxes } from "./shownGeometry.ts";
import fs from "node:fs";
import {
  createFollowingStore,
  parseId,
  fromJson,
  toJson,
  PINNED_FONT_ID,
  type Component,
  type Document,
  type DocumentStore,
  type Node,
  type Operation,
  type Page,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { wasmPath } from "../export/layoutBoxes.test.util.ts";
import { createComponentFromNodeCommand } from "./componentCommand.ts";
import { withFittedGroups } from "./groupFit.ts";
import { withHandDetach } from "./handDetach.ts";
import { withReleasedPercents } from "./percentByHand.ts";
import { withOwnSize } from "./ownSizeByHand.ts";
import { styleFrom } from "./styleEdits.ts";
import { combineOperations, proposeCombine } from "./variantSetEdits.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export { wasmPath };
export const hasWasm = fs.existsSync(wasmPath) || Boolean(process.env.CI);

/** A fixed sequence, so that every run sees the same documents and the same ids. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const openRenderer = (): Promise<RustRenderer> => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

export function emptyDocument(): Document {
  return fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1, document_id: "doc", project_id: "prj", title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
        pages: [{ id: "pg", name: "Page 1", nodes: [], ordered_root_ids: [] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    }),
  );
}

export const storeOf = (document: Document): DocumentStore => createFollowingStore({ document: fromJson(toJson(document)) });

export const pageOf = (document: Document, pageId = "pg"): Page => document.manifest.pages.find((page) => page.id.value === pageId)!;

/** One page alone, with the modes of a view: what the canvas hands the engine. */
export function viewOf(document: Document, pageId: string, modes: Record<string, string> | null, theme: "light" | "dark" | null): Document {
  const page = pageOf(document, pageId);
  return {
    ...document,
    manifest: { ...document.manifest, ...(theme ? { artwork_theme: theme } : {}), pages: [{ ...page, ...(modes ? { modes } : {}) }] },
  } as Document;
}

export function boxesOf(renderer: RustRenderer, document: Document, pageId = "pg"): SceneBox[] {
  return sceneBoxes(renderer.projectShapes(viewOf(document, pageId, null, null), 1000, 700) as never);
}

export interface View {
  name: string;
  pixels: Buffer;
  boxes: Map<string, string>;
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** What the engine draws of one page: at two widths, and in every mode and the dark theme. */
export function look(renderer: RustRenderer, document: Document, pageId = "pg"): View[] {
  const settings: Array<[string, Record<string, string> | null, "dark" | null]> = [["as is", null, null], ["dark theme", null, "dark"]];
  for (const collection of document.token_collections ?? []) {
    for (const mode of collection.modes ?? []) settings.push([`mode ${mode.id}`, { [collection.id.value]: mode.id }, null]);
  }
  const views: View[] = [];
  for (const [name, modes, theme] of settings) {
    for (const width of name === "as is" ? [1000, 420] : [1000]) {
      const scene = renderer.projectFrame!(viewOf(document, pageId, modes, theme), width, 700, { profile: "shapes" });
      views.push({
        name: `${name} at ${width}`,
        // A copy: the renderer reuses its buffer.
        pixels: Buffer.from(scene.rgba.slice().buffer),
        boxes: new Map(scene.nodes.map((node) => [node.id, [node.x, node.y, node.width, node.height].map(round).join(",")])),
      });
    }
  }
  return views;
}

function changedPixels(a: Buffer, b: Buffer): number {
  let count = Math.abs(a.length - b.length) / 4;
  for (let at = 0; at < Math.min(a.length, b.length); at += 4) if (a.readUInt32LE(at) !== b.readUInt32LE(at)) count += 1;
  return count;
}

/** Where two looks differ: the pixels of a view, and the box of every layer that is in both. */
export function differences(before: View[], after: View[], options: { pixels?: boolean; anyIds?: boolean; only?: (id: string) => boolean; views?: (name: string) => boolean; edges?: number; slack?: number } = {}): string[] {
  const found: string[] = [];
  for (const [index, was] of before.entries()) {
    const is = after[index];
    if (options.views && !options.views(was.name)) continue;
    if (!is || is.name !== was.name) {
      found.push(`${was.name}: the views differ`);
      continue;
    }
    if (options.pixels !== false && !was.pixels.equals(is.pixels) && changedPixels(was.pixels, is.pixels) > (options.edges ?? 0)) found.push(`${was.name}: pixels`);
    if (options.anyIds) {
      // New ids (copies, detached layers): the same boxes, whoever owns them.
      const all = (view: View) => [...view.boxes.values()].sort().join(" ");
      if (all(was) !== all(is)) found.push(`${was.name}: boxes ${all(was).slice(0, 300)} -> ${all(is).slice(0, 300)}`);
      continue;
    }
    for (const [id, box] of was.boxes) {
      const now = is.boxes.get(id);
      const near = () => { const to = now!.split(","); return box.split(",").every((value, at) => Math.abs(Number(value) - Number(to[at])) <= (options.slack ?? 0) + 1e-6); };
      if (now !== undefined && now !== box && (options.only?.(id) ?? true) && !near()) found.push(`${was.name}: ${id} ${box} -> ${now}`);
    }
  }
  return found;
}

/** A batch as `routes/Design.tsx` sends it on: groups fitted, tokens and styles let go, percents, own sizes. */
export function editorBatch(document: Document, batch: CanvasBatch, sceneNodes: readonly SceneBox[] | null): CanvasBatch {
  const fitted = withFittedGroups(document, batch, sceneNodes);
  const hand = withHandDetach(document, fitted).batch;
  return withOwnSize(document, withReleasedPercents(document, hand));
}

export function send(store: DocumentStore, batch: CanvasBatch | { operations: Operation[] }, sceneNodes: readonly SceneBox[] | null = null) {
  const document = store.getDocument() as Document;
  return store.applyBatch(editorBatch(document, { expected_revision: document.manifest.revision, operations: batch.operations }, sceneNodes));
}

export interface Generated {
  store: DocumentStore;
  refused: Map<string, string>;
  accepted: Set<string>;
}

const RGB = [[220, 40, 40], [40, 160, 60], [40, 80, 200], [240, 200, 40], [120, 40, 160], [30, 30, 30]] as const;

export function leaf(id: string, kind: Node["kind"], parent: string | null, geometry: [number, number, number, number], over: Record<string, unknown> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: geometry[0], y: geometry[1], width: geometry[2], height: geometry[3], rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", r: 40, g: 80, b: 200, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

/** 5 to 40 layers: components inside components, a set, a slot, styles, variables with modes, widths, grids, percents. */
export function randomDocument(seed: number): Generated {
  const rnd = seeded(seed);
  const int = (max: number) => Math.floor(rnd() * max);
  const pick = <T,>(list: readonly T[]): T => list[int(list.length)]!;
  const chance = (p: number) => rnd() < p;
  const store = storeOf(emptyDocument());
  const refused = new Map<string, string>();
  const accepted = new Set<string>();
  const doc = () => store.getDocument() as Document;
  const attempt = (...operations: Operation[]): boolean => {
    const result = store.applyBatch({ expected_revision: doc().manifest.revision, operations });
    const kind = operations.map((operation) => operation.kind).join("+");
    if (result.ok) accepted.add(kind);
    else if (!refused.has(kind)) refused.set(kind, `${result.error.code} ${result.error.message}`);
    return result.ok;
  };
  const color = () => {
    const [r, g, b] = pick(RGB);
    return { kind: "solid" as const, r, g, b, a: chance(0.2) ? 128 : 255 };
  };
  let count = 0;
  const next = (prefix: string) => `${prefix}${++count}`;
  const layout = () => {
    const padding = { top: int(3) * 4, right: int(3) * 4, bottom: int(3) * 4, left: int(3) * 4 };
    const gap = int(4) * 4;
    const align = pick(["start", "center", "end"] as const);
    const kind = pick(["none", "none", "row", "column", "wrap", "grid"] as const);
    if (kind === "none") return { kind } as const;
    if (kind === "wrap") return { kind, gap, row_gap: int(3) * 4, padding, align };
    if (kind === "grid") return { kind, columns: 2 + int(2), gap, row_gap: int(3) * 4, padding, align };
    return { kind, gap, padding, align };
  };

  attempt({ kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 } });
  attempt({ kind: "CreateTokenCollection", collection: { id: parseId("col"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } });
  attempt({ kind: "CreateToken", token: { id: parseId("t-color"), name: "brand", kind: { kind: "color" }, value: "#336699", alias: null, collection: parseId("col"), mode_values: { night: { value: "#993322" } } } });
  attempt({ kind: "CreateToken", token: { id: parseId("t-space"), name: "gap", kind: { kind: "spacing" }, value: { value: 6, unit: "px" }, alias: null, collection: parseId("col"), mode_values: { night: { value: { value: 14, unit: "px" } } } } });
  attempt({ kind: "CreateToken", token: { id: parseId("t-wide"), name: "wide", kind: { kind: "spacing" }, value: { value: 60, unit: "px" }, alias: null, collection: parseId("col"), mode_values: { night: { value: { value: 80, unit: "px" } } } } });

  /** A layer in `parent`: free parents place their children in cells that do not overlap. */
  const addLeaf = (parent: string, at: number): string => {
    const id = next("n");
    const cell: [number, number, number, number] = [6 + (at % 3) * 76, 6 + Math.floor(at / 3) * 52, 40 + int(30), 20 + int(24)];
    const kind = pick(["rect", "rect", "ellipse", "text"] as const);
    const node = kind === "text"
      ? leaf(id, "text", parent, cell, { text: { characters: pick(["Aa bb", "Label", "One two three", "Q"]), font_size: 12 + int(3) * 2, font_id: PINNED_FONT_ID }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } })
      : leaf(id, kind, parent, cell, { paint: color() });
    if (node.text && chance(0.25)) node.text = { ...node.text, runs: [{ start: 0, end: 1, link: "https://example.com" }] };
    attempt({ kind: "CreateNode", node });
    return id;
  };
  const addFrame = (parent: string | null, geometry: [number, number, number, number], over: Record<string, unknown> = {}): string => {
    const id = next("f");
    attempt({ kind: "CreateNode", node: leaf(id, "frame", parent, geometry, { layout: layout(), paint: chance(0.6) ? color() : { kind: "none" }, ...over }), ...(parent ? {} : { page_id: parseId("pg") }) });
    return id;
  };

  // Components. Their sources stand in the lower part of the page.
  const sources: string[] = [];
  const components: string[] = [];
  const makeComponent = (source: string): string | null => {
    const node = pageOf(doc()).nodes.find((item) => item.id.value === source);
    if (!node) return null;
    const made = createComponentFromNodeCommand({ document: doc(), pageId: "pg", sourceNodeId: source, name: next("Comp") });
    if (!made.ok || !attempt(...made.batch.operations)) return null;
    components.push(made.componentId!);
    return made.componentId!;
  };
  const instance = (component: string, parent: string | null, at: [number, number], over: Partial<Extract<Operation, { kind: "CreateInstance" }>> = {}): string | null => {
    const id = next("i");
    const root = (doc().components.find((item) => item.id.value === component) as Component | undefined);
    if (!root) return null;
    const size = root.nodes.find((node) => node.id.value === root.root_node_id.value)!.geometry;
    return attempt({ kind: "CreateInstance", id: parseId(id), component_id: parseId(component), page_id: parseId("pg"), ...(parent ? { parent_id: parseId(parent) } : {}), geometry: { x: at[0], y: at[1], width: size.width, height: size.height, rotation: 0 }, ...over }) ? id : null;
  };

  const small = addFrame(null, [0, 480, 160, 90]);
  for (let i = 0; i < 2 + int(2); i++) addLeaf(small, i);
  sources.push(small);
  const chip = makeComponent(small);

  const outer = addFrame(null, [180, 480, 240, 130]);
  addLeaf(outer, 0);
  if (chip) instance(chip, outer, [84, 40]);
  sources.push(outer);
  makeComponent(outer);

  const holder = addFrame(null, [440, 480, 200, 120]);
  const slot = addFrame(holder, [8, 8, 180, 90]);
  addLeaf(holder, 4);
  sources.push(holder);
  const slotted = makeComponent(holder);
  let slotName: string | null = null;
  if (slotted) {
    const component = doc().components.find((item) => item.id.value === slotted) as Component;
    const slotNode = component.nodes.find((node) => node.name === slot)!;
    if (attempt({ kind: "UpdateComponent", id: parseId(slotted), patch: { slots: [{ id: "slot1", name: "Body", node_id: slotNode.id, allowed_kinds: ["text", "rect", "ellipse", "instance", "frame"] }] } } as Operation)) slotName = "slot1";
  }

  const stateA = addFrame(null, [660, 480, 120, 60], { layout: { kind: "none" } });
  addLeaf(stateA, 0);
  const stateB = addFrame(null, [800, 480, 120, 60], { layout: { kind: "none" } });
  addLeaf(stateB, 0);
  sources.push(stateA, stateB);
  const a = makeComponent(stateA);
  const b = makeComponent(stateB);
  if (a && b) {
    const pair = [a, b].map((id) => doc().components.find((item) => item.id.value === id) as Component);
    const combined = combineOperations(doc(), proposeCombine(pair, (position) => `axis${position}`), false);
    attempt(...combined.operations);
  }

  // Free layers: up to four frames in the upper part.
  const frames: string[] = [];
  const instances: string[] = [];
  const places: Array<[number, number, number, number]> = [[0, 0, 330, 220], [350, 0, 300, 220], [670, 0, 320, 220], [0, 240, 330, 220]];
  for (const place of places.slice(0, 2 + int(3))) {
    const frame = addFrame(null, place);
    frames.push(frame);
    const children = 2 + int(3);
    for (let at = 0; at < children; at++) {
      if (chance(0.45) && components.length > 0) {
        const id = instance(pick(components), frame, [6 + (at % 2) * 150, 6 + Math.floor(at / 2) * 100]);
        if (id) instances.push(id);
      } else if (chance(0.2)) {
        const inner = addFrame(frame, [6 + (at % 2) * 150, 6 + Math.floor(at / 2) * 100, 130, 90]);
        frames.push(inner);
        addLeaf(inner, 0);
        addLeaf(inner, 1);
      } else addLeaf(frame, at);
    }
  }
  if (slotted && slotName) {
    const host = instance(slotted, pick(frames), [20, 40]);
    if (host) {
      instances.push(host);
      attempt({ kind: "CreateNode", node: leaf(next("s"), "rect", host, [4, 4, 30, 20], { slot: slotName, paint: color() }) });
      if (chip) instance(chip, host, [40, 4], { slot: slotName });
    }
  }
  if (a && b) {
    const id = instance(a, pick(frames), [160, 120]);
    if (id) instances.push(id);
  }

  // Changes of copies.
  const layers = () => pageOf(doc()).nodes;
  const nodeOf = (id: string) => layers().find((node) => node.id.value === id);
  for (const id of instances) {
    const node = nodeOf(id);
    const component = doc().components.find((item) => item.id.value === node?.component_ref?.value) as Component | undefined;
    if (!node || !component) continue;
    for (const key of component.overrides_whitelist) {
      if (!chance(0.25)) continue;
      const value = key.endsWith("characters") ? "Changed" : key.endsWith("visible") ? false : key.endsWith("opacity") ? 0.5 : key.endsWith("name") ? "Renamed" : key.endsWith("font_size") ? 18 : key.includes("paint") ? color() : undefined;
      if (value !== undefined) attempt({ kind: "SetOverride", instance_id: parseId(id), key, value });
    }
    const set = (doc().component_sets ?? []).find((item) => item.members.some((member) => member.component_id.value === component.id.value));
    if (set && chance(0.5)) attempt({ kind: "SetInstanceVariant", instance_id: parseId(id), variant: { [set.axes[0]!.name]: pick(set.axes[0]!.values) } });
    if (chip && chance(0.15) && component.id.value !== chip) attempt({ kind: "SwapInstance", instance_id: parseId(id), target_component_id: parseId(chip), confirm: true });
  }

  // Main layers that are hidden: by the value of a copy, and now and then in the component itself.
  for (const id of instances) {
    const component = doc().components.find((item) => item.id.value === nodeOf(id)?.component_ref?.value) as Component | undefined;
    if (component && chance(0.15)) attempt({ kind: "SetOverride", instance_id: parseId(id), key: `${component.root_node_id.value}.visible`, value: false });
  }
  if (chance(0.3)) attempt({ kind: "UpdateNode", id: parseId(pick([small, stateB])), patch: { visible: false } });

  // Decorations of free layers.
  const free = () => layers().filter((node) => node.parent_id && !sources.includes(node.parent_id.value));
  for (const node of free()) {
    const id = parseId(node.id.value);
    const parent = nodeOf(node.parent_id!.value)!;
    if (node.kind !== "instance") {
      if (chance(0.15)) attempt({ kind: "BindToken", node_id: id, property: "fill", token_id: parseId("t-color") });
      if (chance(0.08) && node.kind !== "text") attempt({ kind: "UpdateNode", id, patch: { surface: { strokes: [{ id: "st", visible: true, thickness: 3, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }] } } as never });
      if (chance(0.08)) attempt({ kind: "UpdateNode", id, patch: { opacity: 0.6 } });
      if (chance(0.05)) attempt({ kind: "UpdateNode", id, patch: { geometry: { ...node.geometry, rotation: 15 } } });
    }
    if (chance(0.15)) attempt({ kind: "SetLayoutItem", id, set: { size_rel: { width: { percent: 20 + int(30), of: "parent" } } } });
    if (parent.layout.kind !== "none" && chance(0.15)) attempt({ kind: "SetLayoutItem", id, set: { margin: { top: int(12), left: int(12) } } });
    if (parent.layout.kind !== "none" && chance(0.1)) attempt({ kind: "UpdateNode", id, patch: { size_mode: ["fill", node.size_mode[1]] } });
    if (parent.layout.kind === "grid" && chance(0.3)) attempt({ kind: "SetGridSpan", id, grid_span: { columns: 2 } });
    if (parent.layout.kind === "none" && chance(0.15)) attempt({ kind: "SetPlacement", id, placement: { x: { kind: pick(["start", "end"] as const), offset: int(20) }, y: { kind: "start", offset: int(20) } } as never });
    if (chance(0.12)) attempt({ kind: "SetWidthOverride", id, range_ids: [parseId("narrow")], set: chance(0.3) ? { visible: false } : { size: { width: 20 + int(60) } } });
    if (node.text && node.kind === "text" && chance(0.3)) attempt({ kind: "SetTextRuns", id, runs: [{ start: 0, end: 1, color: { r: 200, g: 0, b: 0, a: 255 }, underline: true }] as never });
  }
  for (const frame of frames) {
    const node = nodeOf(frame);
    if (!node) continue;
    if (chance(0.2)) attempt({ kind: "UpdateNode", id: parseId(frame), patch: { size_mode: ["fill", "fixed"] } });
    if (node.layout.kind !== "none" && chance(0.3)) attempt({ kind: "BindToken", node_id: parseId(frame), property: "gap", token_id: parseId("t-space") });
    if (chance(0.15)) attempt({ kind: "UpdateNode", id: parseId(frame), patch: { modes: { col: "night" } } as never });
  }
  // A saved style from a layer, used by it.
  const styled = free().find((node) => node.kind === "rect");
  if (styled) {
    const style = styleFrom(styled, "appearance", "Saved");
    if (style) attempt({ kind: "CreateStyle", style }, { kind: "UpdateNode", id: styled.id, patch: { style: style.id.value } as never });
  }
  return { store, refused, accepted };
}
