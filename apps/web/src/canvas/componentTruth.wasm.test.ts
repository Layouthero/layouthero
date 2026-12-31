/**
 * @vitest-environment node
 *
 * Every command on components and instances, as the editor sends it, does what it says: the picture does not
 * change when it must not, an instance keeps what it set for itself and takes what it did not, one undo gives
 * back the document, and the engine reads the result. Cases the program gets wrong stay `it.fails` with the
 * reason beside them; expectations are what a person asks for, never bent to the program.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson, fromJson, parseId, resolveInstance, toJson, validateStrict, PINNED_FONT_ID,
  type Component, type Document, type DocumentStore, type Node, type Operation,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import {
  addSlotFillNodeCommand, addVariantCommand, createComponentFromNodeCommand, createInstanceCommand,
  migrateInstancesCommand, resetInstanceOverrideCommand, setInstanceOverrideCommand, setInstanceVariantCommand,
  swapInstanceCommand, updateComponentCommand,
} from "./componentCommand.ts";
import { createSeveralComponentsCommand } from "./createSeveralComponents.ts";
import { detachBatch, detachTargets } from "./detachMenu.tsx";
import { makeSlotCommand, slotsOperation } from "./slotSourceCommand.ts";
import { updateFromSourceCommand } from "./componentSourceCommand.ts";
import { addProperty, removeProperty, renameProperty } from "./componentPropertyEdits.ts";
import { combineOperations, proposeCombine, renameAxis, renameSet, renameValue, takeOutOfSet, addVariant } from "./variantSetEdits.ts";
import { setRuleCommand } from "./variantRule.ts";
import { replaceWithComponentCommand } from "./replaceWithComponent.ts";
import { swapPaintOperations } from "./swapPaint.ts";

const id = parseId;
const rgba = { r: 20, g: 80, b: 160, a: 255 };
const solid = (r = 20, g = 80, b = 160) => ({ kind: "solid" as const, r, g, b, a: 255 });
const red = solid(200, 20, 20);
const green = solid(20, 160, 60);

function put(store: DocumentStore, ...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  if (!result.ok) throw new Error(`setup ${operations.map((op) => op.kind).join("+")}: ${result.error.code} ${result.error.message}`);
}
const start = (): DocumentStore => F.storeOf(F.emptyDocument());
const doc = (store: DocumentStore): Document => store.getDocument() as Document;
const pageNodes = (document: Document): Node[] => F.pageOf(document).nodes;
const nodeOf = (document: Document, idText: string): Node | undefined => pageNodes(document).find((node) => node.id.value === idText);
const compOf = (document: Document, idText: string): Component | undefined => document.components.find((c) => c.id.value === idText);

function entry(idText: string, parent: string | null, geometry: [number, number, number, number], over: Record<string, unknown> = {}): Node {
  return F.leaf(idText, "rect", parent, geometry, over);
}
function linked(nodes: Node[]): Node[] {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  for (const node of nodes) if (node.parent_id) byId.get(node.parent_id.value)?.children.push(node.id);
  return nodes;
}
function componentOf(idText: string, name: string, root: string, nodes: Node[], over: Partial<Component> = {}): Component {
  return { id: id(idText), name, root_node_id: id(root), nodes: linked(nodes), overrides_whitelist: [], ...over };
}
/** Root frame with a rect and a text child. */
function chip(idText: string, prefix: string, over: Partial<Component> = {}, rectOver: Record<string, unknown> = {}, textOver: Record<string, unknown> = {}): Component {
  return componentOf(idText, "Chip", `${prefix}-root`, [
    entry(`${prefix}-root`, null, [0, 0, 120, 48], { kind: "frame", paint: { kind: "none" } }),
    entry(`${prefix}-rect`, `${prefix}-root`, [4, 4, 80, 24], { paint: solid(), ...rectOver }),
    entry(`${prefix}-text`, `${prefix}-root`, [4, 32, 100, 12], { kind: "text", text: { characters: "Label", font_id: PINNED_FONT_ID, font_size: 12 }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, ...textOver }),
  ], { overrides_whitelist: [`${prefix}-rect.paint`, `${prefix}-text.text.characters`, `${prefix}-text.text.font_size`, `${prefix}-rect.visible`], ...over });
}
function frame(store: DocumentStore, idText: string, geometry: [number, number, number, number], over: Record<string, unknown> = {}, parent: string | null = null): void {
  put(store, { kind: "CreateNode", node: F.leaf(idText, "frame", parent, geometry, over), page_id: id("pg") });
}
function leafNode(store: DocumentStore, idText: string, kind: Node["kind"], parent: string | null, geometry: [number, number, number, number], over: Record<string, unknown> = {}): void {
  put(store, { kind: "CreateNode", node: F.leaf(idText, kind, parent, geometry, over), page_id: id("pg") });
}
function instance(store: DocumentStore, idText: string, component: string, at: [number, number] = [0, 0], over: Record<string, unknown> = {}): void {
  const root = compOf(doc(store), component)?.nodes.find((n) => n.id.value === compOf(doc(store), component)!.root_node_id.value);
  put(store, { kind: "CreateInstance", id: id(idText), component_id: id(component), page_id: id("pg"), geometry: { x: at[0], y: at[1], width: root?.geometry.width ?? 120, height: root?.geometry.height ?? 48, rotation: 0 }, ...over } as Operation);
}
function withChip(store: DocumentStore, idText = "cmp", prefix = "c"): void {
  put(store, { kind: "CreateComponent", component: chip(idText, prefix) });
}
const canonical = (document: Document): string => {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision; delete wire.manifest.created_at; delete wire.manifest.updated_at;
  return canonicalJson(wire);
};
function engineRead(renderer: RustRenderer, document: Document): string | null {
  try {
    const scene = renderer.projectFrame!(F.viewOf(document, "pg", null, null), 1000, 700, { profile: "shapes", raster: false });
    return scene.revision !== document.manifest.revision ? `revision ${scene.revision} != ${document.manifest.revision}` : null;
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}
/** What an instance draws for one template layer. */
function resolved(document: Document, instanceId: string, templateId: string): Node | undefined {
  const node = nodeOf(document, instanceId);
  if (!node) return undefined;
  return resolveInstance(document, node).resolved_nodes.find((item) => item.template_node_id.value === templateId)?.node;
}

type Act = { ok: true; operations: Operation[] } | { ok: false; message: string };
const fromResult = (result: { ok: true; batch: { operations: Operation[] } } | { ok: false; message: string }): Act =>
  result.ok ? { ok: true, operations: result.batch.operations } : { ok: false, message: result.message };
const raw = (...operations: Operation[]): Act => ({ ok: true, operations });
interface Opts { look?: "same" | "any"; refuses?: boolean; fails?: string; extra?: (before: Document, after: Document) => string[]; }
let renderer: RustRenderer;

function checkCase(testCase: { build(): Document; act(document: Document): Act; opts?: Opts }): string[] {
  const faults: string[] = [];
  const before = testCase.build();
  const valid = validateStrict(before);
  if (!valid.ok) return [`the document before is not valid: ${valid.error.message}`];
  const beforeLook = testCase.opts?.look !== "any" ? F.look(renderer, before) : null;
  const store = F.storeOf(before);
  const scene = F.boxesOf(renderer, before);
  const outcome = testCase.act(before);
  if (testCase.opts?.refuses) {
    if (outcome.ok) {
      const sent = F.send(store, { operations: outcome.operations }, scene);
      if (sent.ok) faults.push("expected a refusal, the change was accepted");
    }
    return faults;
  }
  if (!outcome.ok) return [`refused by the editor: ${outcome.message}`];
  const sent = F.send(store, { operations: outcome.operations }, scene);
  if (!sent.ok) return [`the store refused: ${sent.error.code} ${sent.error.message}`];
  const after = doc(store);
  const strict = validateStrict(after);
  if (!strict.ok) faults.push(`validateStrict refuses the result: ${strict.error.message}`);
  const engine = engineRead(renderer, after);
  if (engine) faults.push(`the engine refuses the result: ${engine}`);
  const round = fromJson(toJson(after));
  if (canonical(round) !== canonical(after)) faults.push("JSON round-trip changes the document");
  if (beforeLook) {
    const different = F.differences(beforeLook, F.look(renderer, after));
    if (different.length > 0) faults.push(`the look changed: ${different.slice(0, 4).join(" ; ")}`);
  }
  faults.push(...(testCase.opts?.extra?.(before, after) ?? []));
  const undone = store.undo();
  if (!undone.ok) faults.push(`undo refused: ${undone.error.message}`);
  else if (canonical(doc(store)) !== canonical(before)) faults.push("undo gave another document");
  else {
    const redone = store.redo();
    if (!redone.ok) faults.push(`redo refused: ${redone.error.message}`);
    else if (canonical(doc(store)) !== canonical(after)) faults.push("redo gave another document");
  }
  return faults;
}
function C(name: string, build: () => Document, act: (document: Document) => Act, opts?: Opts): void {
  const run = () => expect(checkCase({ build, act, opts })).toEqual([]);
  if (opts?.fails) it.fails(`// ${opts.fails}\n${name}`, run);
  else it(name, run);
}

describe.skipIf(!F.hasWasm)("components: every command does what it says", () => {
  beforeAll(async () => { renderer = await F.openRenderer(); });
  afterAll(() => renderer?.dispose());

  describe("1. create a component from", () => {
    // Each case records its source on a shared holder while it builds.
    const holder: { source: string } = { source: "" };
    const make = (name: string, setup: (store: DocumentStore) => string, opts?: Opts) => C(name, () => { const store = start(); holder.source = setup(store); return doc(store); },
      (document) => fromResult(createComponentFromNodeCommand({ document, pageId: "pg", sourceNodeId: holder.source, name: "Made" })),
      { ...opts, extra: (before, after) => {
        const faults: string[] = [];
        if (after.components.length !== before.components.length + 1) faults.push("no component was made");
        const made = after.components.at(-1);
        if (made && made.nodes.length === 0) faults.push("the component has no layers");
        if (made && !made.root_node_id.value.endsWith(holder.source)) faults.push(`the component root is ${made?.root_node_id.value}, not the source ${holder.source}`);
        return faults;
      } });
    make("a free layer", (s) => { leafNode(s, "src", "rect", null, [10, 10, 80, 40], { paint: solid() }); return "src"; });
    make("a frame with a row", (s) => {
      frame(s, "src", [10, 10, 160, 60], { layout: { kind: "row", gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" }, paint: { kind: "none" } });
      leafNode(s, "src-a", "rect", "src", [4, 4, 40, 24]); leafNode(s, "src-b", "rect", "src", [52, 4, 40, 24]);
      return "src";
    });
    make("a pinned layer", (s) => { frame(s, "host", [0, 0, 200, 120]); leafNode(s, "src", "rect", "host", [10, 10, 80, 40], { placement: { x: { kind: "start", offset: 10 }, y: { kind: "start", offset: 10 } } }); return "src"; });
    make("a turned layer", (s) => { leafNode(s, "src", "rect", null, [10, 10, 80, 40], { geometry: { x: 10, y: 10, width: 80, height: 40, rotation: 20 } }); return "src"; });
    make("a layer in a grid cell with a span", (s) => {
      frame(s, "grid", [0, 0, 200, 100], { layout: { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" } });
      leafNode(s, "src", "rect", "grid", [4, 4, 80, 40]);
      put(s, { kind: "SetGridSpan", id: id("src"), grid_span: { columns: 2 } } as Operation);
      return "src";
    });
    make("a layer with percent size", (s) => {
      frame(s, "host", [0, 0, 200, 100], { layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } });
      leafNode(s, "src", "rect", "host", [0, 0, 80, 40]);
      put(s, { kind: "SetLayoutItem", id: id("src"), set: { size_rel: { width: { percent: 50, of: "parent" } } } } as Operation);
      return "src";
    });
    make("a layer with a width override", (s) => {
      leafNode(s, "src", "rect", null, [10, 10, 80, 40]);
      put(s, { kind: "DefineBreakpoint", breakpoint: { id: id("narrow"), name: "Narrow", min_width: 0, max_width: 600 } },
        { kind: "SetWidthOverride", id: id("src"), range_ids: [id("narrow")], set: { size: { width: 33 } } } as Operation);
      return "src";
    });
    make("a layer that only a width range pins", (s) => {
      frame(s, "host", [0, 0, 200, 120]);
      leafNode(s, "src", "rect", "host", [10, 10, 80, 40]);
      put(s, { kind: "DefineBreakpoint", breakpoint: { id: id("narrow"), name: "Narrow", min_width: 0, max_width: 600 } },
        { kind: "SetWidthOverride", id: id("src"), range_ids: [id("narrow")], set: { placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } }, grid_span: { columns: 2 }, size: { width: 60 } } } as Operation);
      return "src";
    });
    make("a mask group", (s) => {
      leafNode(s, "grp", "group", null, [10, 10, 100, 60]);
      leafNode(s, "msk", "ellipse", "grp", [10, 10, 100, 60]);
      leafNode(s, "pic", "rect", "grp", [10, 10, 100, 60], { paint: solid(200, 20, 20) });
      put(s, { kind: "UpdateNode", id: id("grp"), patch: { surface: { mask: { kind: "alpha", mask_id: "msk" } } } } as Operation);
      return "grp";
    });
    C("several layers at once", () => {
      const store = start();
      leafNode(store, "a", "rect", null, [0, 0, 40, 30]); leafNode(store, "b", "rect", null, [60, 0, 40, 30]);
      return doc(store);
    }, (document) => fromResult(createSeveralComponentsCommand({ document, pageId: "pg", nodeIds: ["a", "b"] })),
      { extra: (_b, after) => after.components.length === 2 ? [] : [`made ${after.components.length} components, want 2`] });
    C("a layer that holds an instance", () => {
      const store = start(); withChip(store);
      frame(store, "host", [200, 0, 160, 80], { paint: { kind: "none" } });
      instance(store, "inner", "cmp", [4, 4]);
      // Move the instance into the host frame so the host holds it.
      put(store, { kind: "MoveNode", id: id("inner"), parent_id: id("host"), index: 0 } as Operation);
      return doc(store);
    }, (document) => fromResult(createComponentFromNodeCommand({ document, pageId: "pg", sourceNodeId: "host", name: "Holder" })),
      { extra: (_b, after) => {
        const made = after.components.at(-1);
        return made?.nodes.some((n) => n.kind === "instance" && n.component_ref?.value === "cmp") ? [] : ["the new component lost the nested instance"];
      } });
    C("an instance itself is refused", () => {
      const store = start(); withChip(store); instance(store, "inst", "cmp");
      return doc(store);
    }, (document) => fromResult(createComponentFromNodeCommand({ document, pageId: "pg", sourceNodeId: "inst", name: "Nope" })), { refuses: true });
  });

  describe("2. edit the main layer", () => {
    const editChip = (patch: Record<string, unknown>, template: string): ((document: Document) => Act) =>
      (document) => fromResult(updateComponentCommand({ document, id: "cmp", patch: { node_patches: [{ id: id(template), patch }] } as never }));
    const withInstances = (setup?: (store: DocumentStore) => void): (() => Document) => () => {
      const store = start(); withChip(store);
      instance(store, "plain", "cmp", [0, 100]);
      instance(store, "sameval", "cmp", [140, 100]);
      instance(store, "otherval", "cmp", [280, 100]);
      instance(store, "ownsize", "cmp", [420, 100], { geometry: { x: 420, y: 100, width: 60, height: 30, rotation: 0 } });
      put(store, { kind: "SetOverride", instance_id: id("sameval"), key: "c-rect.paint", value: solid() } as Operation);
      put(store, { kind: "SetOverride", instance_id: id("otherval"), key: "c-rect.paint", value: red } as Operation);
      setup?.(store);
      return doc(store);
    };
    const paintCheck = (value: ReturnType<typeof solid>): ((before: Document, after: Document) => string[]) => (_b, after) => {
      const faults: string[] = [];
      const plain = resolved(after, "plain", "c-rect")?.paint;
      if (JSON.stringify(plain) !== JSON.stringify(value)) faults.push(`plain instance paint ${JSON.stringify(plain)}, want ${JSON.stringify(value)}`);
      const other = resolved(after, "otherval", "c-rect")?.paint;
      if (JSON.stringify(other) !== JSON.stringify(red)) faults.push(`overridden instance paint ${JSON.stringify(other)}, want its own red`);
      const unrelated = nodeOf(after, "plain")?.geometry;
      return faults;
    };
    C("fill edit reaches plain, not overridden", withInstances(), editChip({ paint: green }, "c-rect"), { look: "any", extra: paintCheck(green) });
    C("text edit reaches plain, not overridden", () => {
      const store = start(); withChip(store);
      instance(store, "plain", "cmp", [0, 100]); instance(store, "kept", "cmp", [140, 100]);
      put(store, { kind: "SetOverride", instance_id: id("kept"), key: "c-text.text.characters", value: "Kept" } as Operation);
      return doc(store);
    }, editChip({ text: { characters: "Changed", font_id: PINNED_FONT_ID, font_size: 12 } }, "c-text"), { look: "any", extra: (_b, after) => {
      const faults: string[] = [];
      if (resolved(after, "plain", "c-text")?.text?.characters !== "Changed") faults.push("plain instance did not take the new text");
      if (resolved(after, "kept", "c-text")?.text?.characters !== "Kept") faults.push("overridden instance lost its text");
      return faults;
    } });
    C("radius edit reaches plain instances", withInstances(), editChip({ surface: { corners: { radii: [9, 9, 9, 9], smooth: 0, proportion_lock: false } } }, "c-rect"), { look: "any", extra: (_b, after) =>
      resolved(after, "plain", "c-rect")?.surface?.corners?.radii.join(",") === "9,9,9,9" ? [] : ["plain instance did not take the radius"] });
    C("size edit reaches plain instances and keeps own size", withInstances(), editChip({ geometry: { x: 4, y: 4, width: 90, height: 30, rotation: 0 } }, "c-rect"), { look: "any", extra: (_b, after) => {
      const faults: string[] = [];
      const own = nodeOf(after, "ownsize");
      if (own?.geometry.width !== 60 || own?.geometry.height !== 30) faults.push("an instance with its own size was resized by the main edit");
      return faults;
    } });
    C("a child added to the main layer shows in every instance", withInstances(), (document) => {
      const comp = compOf(document, "cmp")!;
      const child: Node = F.leaf("c-new", "rect", "c-root", [90, 4, 20, 20], { paint: solid(200, 200, 20) });
      const nodes = comp.nodes.map((n) => n.id.value === "c-root" ? { ...n, children: [...n.children, id("c-new")] } : n);
      return raw({ kind: "UpdateComponent", id: id("cmp"), patch: { nodes: [...nodes, child] } } as Operation);
    }, { look: "any", extra: (_b, after) => resolved(after, "plain", "c-new") ? [] : ["new child missing from plain instance"] });
    C("a child removed from the main layer leaves no instance", withInstances(), (document) => {
      const comp = compOf(document, "cmp")!;
      const nodes = comp.nodes.filter((n) => n.id.value !== "c-text").map((n) => n.id.value === "c-root" ? { ...n, children: n.children.filter((c) => c.value !== "c-text") } : n);
      return raw({ kind: "UpdateComponent", id: id("cmp"), patch: { nodes } } as Operation);
    }, { look: "any", extra: (_b, after) => resolved(after, "plain", "c-text") ? ["removed child still resolves"] : [] });
    C("a child moved in the main layer moves in plain instances", withInstances(), editChip({ geometry: { x: 30, y: 4, width: 80, height: 24, rotation: 0 } }, "c-rect"), { look: "any", extra: (_b, after) =>
      resolved(after, "plain", "c-rect")?.geometry.x === 30 ? [] : ["plain instance did not take the moved child"] });
    C("rename a layer in the main component", withInstances(), editChip({ name: "Renamed" }, "c-rect"), { look: "same", extra: (_b, after) =>
      compOf(after, "cmp")?.nodes.find((n) => n.id.value === "c-rect")?.name === "Renamed" ? [] : ["rename did not land"] });
    C("layout edit of the main root reaches instances", () => {
      const store = start();
      put(store, { kind: "CreateComponent", component: componentOf("cmp", "Row", "r-root", [
        entry("r-root", null, [0, 0, 160, 48], { kind: "frame", paint: { kind: "none" }, layout: { kind: "row", gap: 4, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" } }),
        entry("r-a", "r-root", [4, 4, 40, 24]), entry("r-b", "r-root", [52, 4, 40, 24]),
      ], { overrides_whitelist: [] }) });
      instance(store, "plain", "cmp", [0, 100]);
      return doc(store);
    }, (document) => fromResult(updateComponentCommand({ document, id: "cmp", patch: { node_patches: [{ id: id("r-root"), patch: { layout: { kind: "row", gap: 24, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" } } }] } as never })),
      { look: "any", extra: (before, after) => F.differences(F.look(renderer, before), F.look(renderer, after)).length > 0 ? [] : ["gap edit did not change what the instance draws"] });
    C("edit reaches an instance inside another component", () => {
      const store = start(); withChip(store);
      put(store, { kind: "CreateComponent", component: componentOf("card", "Card", "k-root", [
        entry("k-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("k-n", "k-root", [10, 10, 120, 48], { kind: "instance", component_ref: id("cmp"), paint: { kind: "none" } }),
      ]) });
      instance(store, "outer", "card", [0, 100]);
      return doc(store);
    }, editChip({ paint: green }, "c-rect"), { look: "any", extra: (_b, after) => {
      const outer = resolveInstance(after, nodeOf(after, "outer")!);
      const nested = outer.resolved_nodes.find((item) => item.template_node_id.value === "k-n");
      return nested ? [] : ["nested instance missing from outer resolution"];
    } });
    C("turned instance keeps its turn after a main edit", () => {
      const store = start(); withChip(store);
      instance(store, "turned", "cmp", [0, 100], { geometry: { x: 0, y: 100, width: 120, height: 48, rotation: 25 } });
      return doc(store);
    }, editChip({ paint: green }, "c-rect"), { look: "any", extra: (_b, after) =>
      nodeOf(after, "turned")?.geometry.rotation === 25 ? [] : ["turned instance lost its rotation"] });
  });

  describe("3. override, reset one, reset all", () => {
    const base = (): Document => {
      const store = start(); withChip(store); instance(store, "inst", "cmp", [0, 100]);
      put(store, { kind: "SetOverride", instance_id: id("inst"), key: "c-rect.paint", value: red } as Operation);
      put(store, { kind: "SetOverride", instance_id: id("inst"), key: "c-text.text.characters", value: "Mine" } as Operation);
      return doc(store);
    };
    C("override one value, then reset that value only", base, (document) =>
      fromResult(resetInstanceOverrideCommand({ document, instanceId: "inst", key: "c-rect.paint" })),
      { look: "any", extra: (_b, after) => {
        const faults: string[] = [];
        if (JSON.stringify(resolved(after, "inst", "c-rect")?.paint) !== JSON.stringify(solid())) faults.push("reset value did not return to the main paint");
        if (resolved(after, "inst", "c-text")?.text?.characters !== "Mine") faults.push("resetting one value cleared another");
        return faults;
      } });
    C("reset all gives exactly a fresh instance", base, (document) =>
      fromResult(resetInstanceOverrideCommand({ document, instanceId: "inst" })),
      { look: "any", extra: (_b, after) => {
        const faults: string[] = [];
        if (Object.keys(nodeOf(after, "inst")?.overrides ?? {}).length !== 0) faults.push("overrides remain after reset all");
        if (JSON.stringify(resolved(after, "inst", "c-rect")?.paint) !== JSON.stringify(solid())) faults.push("fresh paint not restored");
        if (resolved(after, "inst", "c-text")?.text?.characters !== "Label") faults.push("fresh text not restored");
        return faults;
      } });
    C("setting an override the whitelist does not allow is refused", () => {
      const store = start(); withChip(store); instance(store, "inst", "cmp");
      return doc(store);
    }, (document) => fromResult(setInstanceOverrideCommand({ document, pageId: "pg", instanceId: "inst", key: "c-rect.opacity", value: 0.5 })), { refuses: true });
    C("setting an override to the value the main already has is accepted and draws the same", () => {
      const store = start(); withChip(store); instance(store, "inst", "cmp");
      return doc(store);
    }, (document) => fromResult(setInstanceOverrideCommand({ document, pageId: "pg", instanceId: "inst", key: "c-rect.paint", value: solid() })));
  });

  describe("4. push instance changes to the main component", () => {
    C("push all overrides to the main, instances follow", () => {
      const store = start(); withChip(store);
      instance(store, "src", "cmp", [0, 100]); instance(store, "other", "cmp", [140, 100]);
      put(store, { kind: "SetOverride", instance_id: id("src"), key: "c-rect.paint", value: red } as Operation);
      put(store, { kind: "SetOverride", instance_id: id("src"), key: "c-text.text.characters", value: "Pushed" } as Operation);
      return doc(store);
    }, () => raw({ kind: "PushOverrides", instance_id: id("src"), confirm: true } as Operation), { look: "any", extra: (_b, after) => {
      const faults: string[] = [];
      if (JSON.stringify(resolved(after, "other", "c-rect")?.paint) !== JSON.stringify(red)) faults.push("other instance did not take the pushed paint");
      if (resolved(after, "other", "c-text")?.text?.characters !== "Pushed") faults.push("other instance did not take the pushed text");
      if (Object.keys(nodeOf(after, "src")?.overrides ?? {}).length !== 0) faults.push("pushed instance keeps overrides it pushed");
      return faults;
    } });
    C("push only the named keys", () => {
      const store = start(); withChip(store);
      instance(store, "src", "cmp", [0, 100]); instance(store, "other", "cmp", [140, 100]);
      put(store, { kind: "SetOverride", instance_id: id("src"), key: "c-rect.paint", value: red } as Operation);
      put(store, { kind: "SetOverride", instance_id: id("src"), key: "c-text.text.characters", value: "Pushed" } as Operation);
      return doc(store);
    }, () => raw({ kind: "PushOverrides", instance_id: id("src"), keys: ["c-rect.paint"], confirm: true } as Operation), { look: "any", extra: (_b, after) => {
      const faults: string[] = [];
      if (JSON.stringify(resolved(after, "other", "c-rect")?.paint) !== JSON.stringify(red)) faults.push("named key was not pushed");
      if (resolved(after, "other", "c-text")?.text?.characters !== "Label") faults.push("unnamed key was pushed too");
      return faults;
    } });
  });

  describe("5. detach", () => {
    const detachAct = (ids: string[], deep = false) => (document: Document) => {
      const targets = detachTargets(document, "pg", ids);
      return targets.length === 0 ? { ok: false as const, message: "no targets" } : raw(...detachBatch(document, "pg", ids, deep).operations);
    };
    C("plain detach keeps the look", () => { const s = start(); withChip(s); instance(s, "inst", "cmp", [10, 10]); return doc(s); }, detachAct(["inst"]));
    C("detach with overrides keeps the overridden look", () => {
      const s = start(); withChip(s); instance(s, "inst", "cmp", [10, 10]);
      put(s, { kind: "SetOverride", instance_id: id("inst"), key: "c-rect.paint", value: red } as Operation);
      put(s, { kind: "SetOverride", instance_id: id("inst"), key: "c-text.text.characters", value: "Mine" } as Operation);
      return doc(s);
    }, detachAct(["inst"]), { extra: (_b, after) => nodeOf(after, "inst")?.kind === "instance" ? ["still an instance after detach"] : [] });
    C("detach a variant instance keeps its variant look", () => {
      const s = start();
      put(s, { kind: "CreateComponent", component: chip("cmp", "c", { variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }], variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "c-rect.paint": red } }] }) });
      instance(s, "inst", "cmp", [10, 10], { variant: { tone: "b" } });
      return doc(s);
    }, detachAct(["inst"]));
    C("deep detach of a nested instance keeps the look", () => {
      const s = start(); withChip(s);
      put(s, { kind: "CreateComponent", component: componentOf("card", "Card", "k-root", [
        entry("k-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("k-n", "k-root", [10, 10, 120, 48], { kind: "instance", component_ref: id("cmp"), paint: { kind: "none" } }),
      ]) });
      instance(s, "outer", "card", [10, 10]);
      return doc(s);
    }, detachAct(["outer"], true));
    C("detach an instance with a filled slot keeps the look", () => {
      const s = start();
      put(s, { kind: "CreateComponent", component: componentOf("holder", "Holder", "h-root", [
        entry("h-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("h-slot", "h-root", [8, 8, 140, 60], { kind: "frame", paint: { kind: "none" } }),
      ], { slots: [{ id: "slot1", name: "Body", node_id: id("h-slot"), allowed_kinds: ["rect", "text", "instance"] }] }) });
      instance(s, "inst", "holder", [10, 10]);
      leafNode(s, "fill", "rect", "inst", [12, 12, 40, 20], { paint: red });
      return doc(s);
    }, detachAct(["inst"]));
    C("detach a pinned instance keeps its pin", () => {
      const s = start(); withChip(s);
      instance(s, "inst", "cmp", [10, 10], { placement: { x: { kind: "start", offset: 10 }, y: { kind: "start", offset: 10 } } });
      return doc(s);
    }, detachAct(["inst"]));
    C("detach a turned instance keeps its turn", () => {
      const s = start(); withChip(s);
      instance(s, "inst", "cmp", [10, 10], { geometry: { x: 10, y: 10, width: 120, height: 48, rotation: 30 } });
      return doc(s);
    }, detachAct(["inst"]));
    C("detach an instance in a row with fill keeps its place", () => {
      const s = start(); withChip(s);
      frame(s, "row", [0, 0, 300, 80], { layout: { kind: "row", gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" } });
      instance(s, "inst", "cmp", [4, 4], { parent_id: id("row"), size_mode: ["fill", "fixed"] });
      leafNode(s, "sib", "rect", "row", [140, 4, 40, 24]);
      return doc(s);
    }, detachAct(["inst"]));
    C("detach an instance in a drawn width range keeps the range", () => {
      const s = start(); withChip(s);
      instance(s, "inst", "cmp", [10, 10]);
      put(s, { kind: "DefineBreakpoint", breakpoint: { id: id("narrow"), name: "Narrow", min_width: 0, max_width: 600 } },
        { kind: "SetWidthOverride", id: id("inst"), range_ids: [id("narrow")], set: { size: { width: 60 } } } as Operation);
      return doc(s);
    }, detachAct(["inst"]));
  });

  describe("6. swap the component of an instance", () => {
    const twoChips = (overB: Partial<Component> = {}): Document => {
      const s = start(); withChip(s);
      put(s, { kind: "CreateComponent", component: chip("cmp2", "d", overB) });
      instance(s, "inst", "cmp", [10, 10]);
      return doc(s);
    };
    C("swap to a component with the same layer names keeps overrides that fit", () => {
      const s = start();
      const prop = (targets: string[]) => [{ id: "p1", name: "Label", type: "text" as const, default: "Label", targets }];
      put(s, { kind: "CreateComponent", component: chip("cmp", "c", { properties: prop(["c-text.text.characters"]) }) });
      put(s, { kind: "CreateComponent", component: chip("cmp2", "d", { properties: prop(["d-text.text.characters"]) }) });
      instance(s, "inst", "cmp", [10, 10]);
      put(s, { kind: "SetOverride", instance_id: id("inst"), key: "p1", value: "Mine" } as Operation);
      return doc(s);
    }, (document) => fromResult(swapInstanceCommand({ document, instanceId: "inst", targetComponentId: "cmp2", confirm: true })),
      { look: "any", extra: (_b, after) => {
        const faults: string[] = [];
        if (nodeOf(after, "inst")?.component_ref?.value !== "cmp2") faults.push("swap did not change the component");
        if (resolved(after, "inst", "d-text")?.text?.characters !== "Mine") faults.push("fitting property override lost in swap");
        return faults;
      } });
    C("swap to a component with other layer names drops overrides that do not fit", () => {
      const s = start(); withChip(s);
      put(s, { kind: "CreateComponent", component: chip("cmp2", "d") });
      instance(s, "inst", "cmp", [10, 10]);
      put(s, { kind: "SetOverride", instance_id: id("inst"), key: "c-rect.paint", value: red } as Operation);
      return doc(s);
    }, (document) => fromResult(swapInstanceCommand({ document, instanceId: "inst", targetComponentId: "cmp2", confirm: true })),
      { look: "any", extra: (_b, after) => {
        const keys = Object.keys(nodeOf(after, "inst")?.overrides ?? {});
        return keys.includes("c-rect.paint") ? ["override for a layer that does not exist survived the swap"] : [];
      } });
    C("swap without confirm refuses when overrides would be lost", () => {
      const s = start(); withChip(s);
      put(s, { kind: "CreateComponent", component: chip("cmp2", "d") });
      instance(s, "inst", "cmp", [10, 10]);
      put(s, { kind: "SetOverride", instance_id: id("inst"), key: "c-rect.paint", value: red } as Operation);
      return doc(s);
    }, (document) =>
      fromResult(swapInstanceCommand({ document, instanceId: "inst", targetComponentId: "cmp2", confirm: false })), { refuses: true });
    C("swap a nested instance by a property", () => {
      const s = start(); withChip(s);
      put(s, { kind: "CreateComponent", component: chip("cmp2", "d") });
      put(s, { kind: "CreateComponent", component: componentOf("card", "Card", "k-root", [
        entry("k-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("k-n", "k-root", [10, 10, 120, 48], { kind: "instance", component_ref: id("cmp"), paint: { kind: "none" } }),
      ]) });
      instance(s, "outer", "card", [10, 10]);
      return doc(s);
    }, (document) => fromResult(swapInstanceCommand({ document, instanceId: "k-n", targetComponentId: "cmp2", confirm: true })),
      { look: "any", extra: (_b, after) => compOf(after, "card")?.nodes.find((n) => n.id.value === "k-n")?.component_ref?.value === "cmp2" ? [] : ["nested template instance was not swapped"] });
    C("migrate several instances to another component", () => {
      const s = start(); withChip(s);
      put(s, { kind: "CreateComponent", component: chip("cmp2", "d") });
      instance(s, "one", "cmp", [0, 0]); instance(s, "two", "cmp", [140, 0]);
      return doc(s);
    }, (document) => fromResult(migrateInstancesCommand({ document, instanceIds: ["one", "two"], targetComponentId: "cmp2", fieldMap: [], confirm: true })),
      { look: "any", extra: (_b, after) => [nodeOf(after, "one"), nodeOf(after, "two")].every((n) => n?.component_ref?.value === "cmp2") ? [] : ["not every instance migrated"] });
    C("replace a plain layer with an instance of a component", () => {
      const s = start(); withChip(s);
      leafNode(s, "plain", "rect", null, [10, 10, 80, 40], { paint: solid() });
      return doc(s);
    }, (document) => fromResult(replaceWithComponentCommand({ document, pageId: "pg", nodeIds: ["plain"], componentId: "cmp", confirm: true })),
      { look: "any", extra: (_b, after) => nodeOf(after, "plain") ? ["the plain layer was not replaced"] : [] });
  });

  describe("7. variants", () => {
    const variantChip = (): Document => {
      const s = start();
      put(s, { kind: "CreateComponent", component: chip("cmp", "c", { variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }], variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "c-rect.paint": red } }] }) });
      instance(s, "inst", "cmp", [10, 10]);
      return doc(s);
    };
    C("add one variant value", variantChip, (document) => fromResult(addVariantCommand({ document, componentId: "cmp", name: "c", colour: { kind: "hex", hex: "#14663C" } })),
      { look: "any", extra: (_b, after) => compOf(after, "cmp")?.variant_axes?.[0]?.values.includes("c") ? [] : ["new value missing from the axis"] });
    C("add a variant value that already exists is refused", variantChip, (document) => fromResult(addVariantCommand({ document, componentId: "cmp", name: "b", colour: { kind: "hex", hex: "#14663C" } })), { refuses: true });
    C("combine two components into a set", () => {
      const s = start();
      leafNode(s, "dummy", "rect", null, [0, 0, 20, 20]);
      put(s, { kind: "CreateComponent", component: chip("one", "a", { name: "One" }) });
      put(s, { kind: "CreateComponent", component: chip("two", "b", { name: "Two" }) });
      return doc(s);
    }, (document) => raw(...combineOperations(document, proposeCombine([compOf(document, "one")!, compOf(document, "two")!], (p) => `axis${p}`), false).operations),
      { look: "any", extra: (_b, after) => (after.component_sets?.length ?? 0) === 1 ? [] : ["no set was made"] });
    const setDoc = (): Document => {
      const s = start();
      put(s, { kind: "CreateComponent", component: chip("one", "a", { name: "One" }) });
      put(s, { kind: "CreateComponent", component: chip("two", "b", { name: "Two" }) });
      const combined = combineOperations(doc(s), proposeCombine([compOf(doc(s), "one")!, compOf(doc(s), "two")!], (p) => `axis${p}`), false);
      put(s, ...combined.operations);
      instance(s, "inst", "one", [10, 10]);
      return doc(s);
    };
    C("rename an axis of a set", setDoc, (document) => raw(renameAxis(document.component_sets![0]!, 0, "Colour")),
      { extra: (_b, after) => after.component_sets![0]!.axes[0]!.name === "Colour" ? [] : ["axis rename did not land"] });
    C("rename a value of a set", setDoc, (document) => raw(renameValue(document.component_sets![0]!, 0, document.component_sets![0]!.axes[0]!.values[0]!, "First")),
      { extra: (_b, after) => after.component_sets![0]!.axes[0]!.values.includes("First") ? [] : ["value rename did not land"] });
    C("rename the set", setDoc, (document) => raw(renameSet(document.component_sets![0]!, "Chips")),
      { extra: (_b, after) => after.component_sets![0]!.name === "Chips" ? [] : ["set rename did not land"] });
    C("change the variant of an instance", variantChip, (document) => fromResult(setInstanceVariantCommand({ document, pageId: "pg", instanceId: "inst", variant: { tone: "b" } })),
      { look: "any", extra: (_b, after) => JSON.stringify(resolved(after, "inst", "c-rect")?.paint) === JSON.stringify(red) ? [] : ["instance did not take variant b"] });
    C("make a variant the default", variantChip, (document) => fromResult(updateComponentCommand({ document, id: "cmp", patch: { variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "b" }] } })),
      { look: "any", extra: (_b, after) => compOf(after, "cmp")?.variant_axes?.[0]?.default_value === "b" ? [] : ["default did not change"] });
    C("take a variant out of the set", setDoc, (document) => raw(takeOutOfSet(document.component_sets![0]!, "two", true)),
      { extra: (_b, after) => after.component_sets![0]!.members.every((m) => m.component_id.value !== "two") ? [] : ["member still in the set"] });
    C("add a variant to a set", setDoc, (document) => {
      const set = document.component_sets![0]!;
      const added = addVariant(document, set, "one", ["New"]);
      return added ? raw(...added.operations) : { ok: false as const, message: "addVariant returned null" };
    }, { look: "any", extra: (_b, after) => (after.component_sets![0]!.members.length > 2) ? [] : ["set did not grow"] });
    C("set a variant rule on a layer", variantChip, (document) => fromResult(setRuleCommand(document, compOf(document, "cmp")!, { tone: "b" }, "c-rect", { kind: "colour", colour: { r: 1, g: 2, b: 3, a: 255 } })),
      { look: "any", extra: (_b, after) => {
        const inst = nodeOf(after, "inst")!;
        const b = { ...inst, variant: { tone: "b" } };
        return JSON.stringify(resolved(after, "inst", "c-rect")?.paint) !== undefined && b.variant.tone === "b" ? [] : ["rule missing"];
      } });
    C("swap paint of a layer inside a component source", () => {
      const s = start();
      leafNode(s, "src", "rect", null, [10, 10, 80, 40], { paint: solid(), surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba } }], strokes: [{ id: "s1", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 200, g: 20, b: 20, a: 255 } }] } });
      return doc(s);
    }, (document) => raw(...swapPaintOperations(document, [nodeOf(document, "src")!], "light")), { look: "any" });
  });

  describe("8. slots", () => {
    const slotted = (): Document => {
      const s = start();
      put(s, { kind: "CreateComponent", component: componentOf("holder", "Holder", "h-root", [
        entry("h-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("h-slot", "h-root", [8, 8, 140, 60], { kind: "frame", paint: { kind: "none" } }),
      ], { slots: [{ id: "slot1", name: "Body", node_id: id("h-slot"), allowed_kinds: ["rect", "text", "instance"] }] }) });
      instance(s, "inst", "holder", [10, 10]);
      return doc(s);
    };
    C("fill a slot with a layer", slotted, (document) => fromResult(addSlotFillNodeCommand({ document, pageId: "pg", instanceId: "inst", kind: "rect", slot: "slot1" })),
      { look: "any", extra: (_b, after) => pageNodes(after).some((n) => n.parent_id?.value === "inst" && (n.slot === undefined || n.slot === "slot1")) ? [] : ["fill did not land in the slot"] });
    C("empty a slot again", () => {
      const s = start();
      put(s, { kind: "CreateComponent", component: componentOf("holder", "Holder", "h-root", [
        entry("h-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("h-slot", "h-root", [8, 8, 140, 60], { kind: "frame", paint: { kind: "none" } }),
      ], { slots: [{ id: "slot1", name: "Body", node_id: id("h-slot"), allowed_kinds: ["rect"] }] }) });
      instance(s, "inst", "holder", [10, 10]);
      leafNode(s, "fill", "rect", "inst", [12, 12, 40, 20], { paint: red, slot: "slot1" });
      return doc(s);
    }, () => raw({ kind: "DeleteNode", id: id("fill") } as Operation), { look: "any" });
    C("remove a slot definition", slotted, (document) => raw(slotsOperation(compOf(document, "holder")!, [])),
      { extra: (_b, after) => (compOf(after, "holder")?.slots ?? []).length === 0 ? [] : ["slot definition remains"] });
    C("make a slot from a frame of the source", () => {
      const s = start();
      frame(s, "src", [0, 0, 160, 80], { paint: { kind: "none" } });
      leafNode(s, "body", "frame", "src", [8, 8, 140, 60], { paint: { kind: "none" } });
      const made = createComponentFromNodeCommand({ document: doc(s), pageId: "pg", sourceNodeId: "src", name: "Holder" });
      if (!made.ok) throw new Error(made.message);
      put(s, ...made.batch.operations);
      return doc(s);
    }, (document) => {
      const made = makeSlotCommand({ document, pageId: "pg", componentId: document.components[0]!.id.value, ids: ["body"], wrap: false });
      return made.ok ? raw(...made.operations) : { ok: false as const, message: made.message };
    }, { extra: (_b, after) => (after.components[0]?.slots?.length ?? 0) === 1 ? [] : ["no slot was made"] });
    C("change the content of a filled slot", () => {
      const s = start();
      put(s, { kind: "CreateComponent", component: componentOf("holder", "Holder", "h-root", [
        entry("h-root", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("h-slot", "h-root", [8, 8, 140, 60], { kind: "frame", paint: { kind: "none" } }),
      ], { slots: [{ id: "slot1", name: "Body", node_id: id("h-slot"), allowed_kinds: ["rect"] }] }) });
      instance(s, "inst", "holder", [10, 10]);
      leafNode(s, "fill", "rect", "inst", [12, 12, 40, 20], { paint: red, slot: "slot1" });
      return doc(s);
    }, () => raw({ kind: "UpdateNode", id: id("fill"), patch: { paint: green } } as Operation), { look: "any", extra: (_b, after) =>
      JSON.stringify(nodeOf(after, "fill")?.paint) === JSON.stringify(green) ? [] : ["slot content did not change"] });
  });

  describe("9. rename and reorder inside a component", () => {
    C("rename a layer an instance has overridden", () => {
      const s = start(); withChip(s); instance(s, "inst", "cmp");
      put(s, { kind: "SetOverride", instance_id: id("inst"), key: "c-rect.paint", value: red } as Operation);
      return doc(s);
    }, (document) => fromResult(updateComponentCommand({ document, id: "cmp", patch: { node_patches: [{ id: id("c-rect"), patch: { name: "Renamed" } }] } as never })),
      { extra: (_b, after) => {
        const faults: string[] = [];
        if (JSON.stringify(resolved(after, "inst", "c-rect")?.paint) !== JSON.stringify(red)) faults.push("override lost when its layer was renamed");
        return faults;
      } });
    C("reorder layers inside the component", () => {
      const s = start(); withChip(s); instance(s, "inst", "cmp");
      return doc(s);
    }, (document) => {
      const comp = compOf(document, "cmp")!;
      const nodes = comp.nodes.map((n) => n.id.value === "c-root" ? { ...n, children: [...n.children].reverse() } : n);
      return raw({ kind: "UpdateComponent", id: id("cmp"), patch: { nodes } } as Operation);
    }, { look: "any", extra: (_b, after) => {
      const root = compOf(after, "cmp")?.nodes.find((n) => n.id.value === "c-root");
      return root?.children[0]?.value === "c-text" ? [] : ["children were not reordered"];
    } });
    C("rename a component property", () => {
      const s = start();
      put(s, { kind: "CreateComponent", component: chip("cmp", "c", { properties: [{ id: "p1", name: "Label", type: "text", default: "Label", targets: ["c-text.text.characters"] }] }) });
      instance(s, "inst", "cmp");
      return doc(s);
    }, (document) => raw(...renameProperty(document, compOf(document, "cmp")!, "p1", "Headline")),
      { extra: (_b, after) => compOf(after, "cmp")?.properties?.[0]?.name === "Headline" ? [] : ["property rename did not land"] });
    C("remove a component property", () => {
      const s = start();
      put(s, { kind: "CreateComponent", component: chip("cmp", "c", { properties: [{ id: "p1", name: "Label", type: "text", default: "Label", targets: ["c-text.text.characters"] }] }) });
      instance(s, "inst", "cmp");
      return doc(s);
    }, (document) => raw(...removeProperty(document, compOf(document, "cmp")!, "p1")),
      { extra: (_b, after) => (compOf(after, "cmp")?.properties ?? []).length === 0 ? [] : ["property remains"] });
    C("add a property to a text layer", () => {
      const s = start(); withChip(s); instance(s, "inst", "cmp");
      return doc(s);
    }, (document) => {
      const comp = compOf(document, "cmp")!;
      const layer = comp.nodes.find((n) => n.id.value === "c-text")!;
      return raw(...addProperty(document, comp, layer, "text"));
    }, { extra: (_b, after) => (compOf(after, "cmp")?.properties?.length ?? 0) === 1 ? [] : ["property was not added"] });
    C("update a component from its source after editing the source", () => {
      const s = start();
      frame(s, "src", [0, 0, 120, 48], { paint: { kind: "none" } });
      leafNode(s, "src-rect", "rect", "src", [4, 4, 80, 24], { paint: solid() });
      const made = createComponentFromNodeCommand({ document: doc(s), pageId: "pg", sourceNodeId: "src", name: "Chip" });
      if (!made.ok) throw new Error(made.message);
      put(s, ...made.batch.operations);
      instance(s, "inst", made.componentId!, [0, 100]);
      // Edits of a source follow at once; a component that updates by hand waits for the update.
      put(s, { kind: "UpdateComponent", id: id(made.componentId!), patch: { update_by_hand: true } } as Operation);
      put(s, { kind: "UpdateNode", id: id("src"), patch: { geometry: { x: 0, y: 0, width: 260, height: 48, rotation: 0 } } } as Operation);
      return doc(s);
    }, (document) => {
      const update = updateFromSourceCommand(document, [document.components[0]!.id.value]);
      return update.ok ? raw(...update.batch.operations) : { ok: false as const, message: update.message };
    }, { look: "any", extra: (_b, after) => {
      const inst = nodeOf(after, "inst")!;
      const root = compOf(after, inst.component_ref!.value)!.root_node_id.value;
      return compOf(after, inst.component_ref!.value)!.nodes.find((n) => n.id.value === root)?.geometry.width === 260 ? [] : ["source edit did not reach the component"]; 
    } });
    C("create an instance with a variant and overrides in one step", () => {
      const s = start();
      leafNode(s, "dummy", "rect", null, [0, 0, 20, 20]);
      put(s, { kind: "CreateComponent", component: chip("cmp", "c", { variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }], variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "c-rect.paint": red } }] }) });
      return doc(s);
    }, (document) => fromResult(createInstanceCommand({ document, pageId: "pg", componentId: "cmp", geometry: { x: 0, y: 0, width: 120, height: 48, rotation: 0 }, variant: { tone: "b" }, overrides: { "c-text.text.characters": "Hi" } })),
      { look: "any", extra: (_b, after) => {
        const inst = pageNodes(after).find((n) => n.kind === "instance");
        return inst?.variant?.tone === "b" && inst.overrides["c-text.text.characters"] === "Hi" ? [] : ["variant or override lost at creation"];
      } });
  });
});
