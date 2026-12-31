/**
 * @vitest-environment node
 *
 * What uses a deleted or renamed thing names nothing that is gone, keeps its look unless the window says otherwise,
 * and one undo gives back the document before. A batch is applied by the TypeScript core; the document after it is
 * read by the engine in WebAssembly, which checks it strictly and lays it out. The engine is the Rust core: a
 * document it reads with the same revision and no error is accepted by both cores.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson, parseId, toJson, validateStrict, PINNED_FONT_ID,
  resolveInstance,
  type Component, type Document, type DocumentStore, type Node, type Operation, type SavedStyle, type Token,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { deleteTokenCommand, tokenDeletionNotes, tokenUseCount, updateTokenCommand } from "./tokenCommand.ts";
import { updateComponentCommand } from "./componentCommand.ts";
import { deleteComponentCommand } from "./deleteComponent.ts";
import { deleteNodeCommand } from "./nodeCommand.ts";
import { deletePageCommand, renamePageCommand } from "./pageCommand.ts";
import { removeProperty, renameProperty } from "./componentPropertyEdits.ts";
import { slotsOperation } from "./slotSourceCommand.ts";
import { instanceSetState, renameSet, renameAxis, renameValue } from "./variantSetEdits.ts";
import { checkSite, exportHtml, splitDismissed } from "@layouthero/export";
import { createIncrementalAuditState } from "@layouthero/quality";
import { cornersLost } from "./StyleList.tsx";

const id = parseId;
const rgba = { r: 20, g: 80, b: 160, a: 255 };
const solid = (r = 20, g = 80, b = 160) => ({ kind: "solid" as const, r, g, b, a: 255 });
const color = (idText: string, name: string, value = "#336699", over: Partial<Token> = {}): Token => ({
  id: id(idText), name, kind: { kind: "color" }, value, alias: null, ...over,
});
const spacingToken = (idText: string, name: string, value: number, over: Partial<Token> = {}): Token => ({
  id: id(idText), name, kind: { kind: "spacing" }, value: { value, unit: "px" }, alias: null, ...over,
});

function put(store: DocumentStore, ...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  if (!result.ok) throw new Error(`setup ${operations.map((op) => op.kind).join("+")}: ${result.error.code} ${result.error.message}`);
}

function start(): DocumentStore {
  return F.storeOf(F.emptyDocument());
}

function box(store: DocumentStore, extra: Record<string, unknown> = {}): void {
  put(store, { kind: "CreateNode", node: F.leaf("box", "rect", null, [10, 10, 80, 60], { paint: solid(), ...extra }), page_id: id("pg") });
}

function entry(idText: string, parent: string | null, geometry: [number, number, number, number], over: Record<string, unknown> = {}): Node {
  return F.leaf(idText, "rect", parent, geometry, over);
}

function componentOf(idText: string, name: string, root: string, nodes: Node[], over: Partial<Component> = {}): Component {
  return { id: id(idText), name, root_node_id: id(root), nodes: linked(nodes), overrides_whitelist: [], ...over };
}

function linked(nodes: Node[]): Node[] {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  for (const node of nodes) if (node.parent_id) byId.get(node.parent_id.value)?.children.push(node.id);
  return nodes;
}

function frame(store: DocumentStore, idText: string, geometry: [number, number, number, number], over: Record<string, unknown> = {}, parent: string | null = null): void {
  put(store, { kind: "CreateNode", node: F.leaf(idText, "frame", parent, geometry, over), page_id: id("pg") });
}

function instance(store: DocumentStore, idText: string, component: string, at: [number, number] = [0, 0], over: Record<string, unknown> = {}): void {
  put(store, { kind: "CreateInstance", id: id(idText), component_id: id(component), page_id: id("pg"), geometry: { x: at[0], y: at[1], width: 100, height: 40, rotation: 0 }, ...over } as Operation);
}

const canonical = (document: Document): string => {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return canonicalJson(wire);
};

function placesOf(value: unknown, needle: string, path = ""): string[] {
  if (typeof value === "string") return value.includes(needle) ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((item, at) => placesOf(item, needle, `${path}[${at}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => {
      const at = path ? `${path}.${key}` : key;
      return [...(key.includes(needle) ? [at] : []), ...placesOf(item, needle, at)];
    });
  }
  return [];
}

function engineRead(renderer: RustRenderer, document: Document): string | null {
  try {
    const scene = renderer.projectFrame!(F.viewOf(document, "pg", null, null), 1000, 700, { profile: "shapes", raster: false });
    if (scene.revision !== document.manifest.revision) return `revision ${scene.revision} != ${document.manifest.revision}`;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

type Act = { ok: true; operations: Operation[]; retryWithConfirm?: boolean } | { ok: false; message: string };

interface Case {
  thing: string;
  field: string;
  build(): Document;
  gone(document: Document): string;
  act(document: Document): Act;
  refuses?: boolean;
  fault?: boolean;
  look?: "same" | "window";
  allowGone?: RegExp[];
}

function applyAct(store: DocumentStore, act: Act): { ok: boolean; message?: string; hadConfirmation?: boolean; error?: unknown } {
  if (!act.ok) return { ok: false, message: act.message };
  const first = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: act.operations });
  if (first.ok) return { ok: true };
  const details = (first.error.details ?? {}) as { losses?: unknown[] };
  if (act.retryWithConfirm && Array.isArray(details.losses) && details.losses.length > 0) {
    const retried = act.operations.map((op) => (op.kind === "UpdateComponent" ? { ...op, confirm: true as const } : op));
    const second = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: retried });
    return second.ok ? { ok: true, hadConfirmation: true } : { ok: false, message: second.error.message, error: second.error };
  }
  return { ok: false, message: `${first.error.code} ${first.error.message}`, error: first.error };
}

function checkCase(renderer: RustRenderer, testCase: Case): string[] {
  const faults: string[] = [];
  const before = testCase.build();
  const valid = validateStrict(before);
  if (!valid.ok) return [`the document before is not valid: ${valid.error.message}`];
  const gone = testCase.gone(before);
  const beforeLook = testCase.look === "same" ? F.look(renderer, before) : null;
  const store = F.storeOf(before);
  const startCanonical = canonical(before);
  const outcome = applyAct(store, testCase.act(before));
  if (testCase.refuses) {
    if (outcome.ok) faults.push(`expected a refusal, the change was accepted`);
    return faults;
  }
  if (!outcome.ok) {
    faults.push(`refused by the product: ${outcome.message}`);
    return faults;
  }
  const after = store.getDocument() as Document;
  const strict = validateStrict(after);
  if (!strict.ok) faults.push(`validateStrict refuses the result: ${strict.error.message}`);
  const engine = engineRead(renderer, after);
  if (engine) faults.push(`the engine refuses the result: ${engine}`);
  const wire = JSON.parse(toJson(after)) as unknown;
  const places = placesOf(wire, gone).filter((path) => !(testCase.allowGone ?? []).some((rule) => rule.test(path)));
  if (places.length > 0) faults.push(`still names ${gone} at ${places.slice(0, 6).join(", ")}`);
  if (beforeLook && testCase.look === "same") {
    const different = F.differences(beforeLook, F.look(renderer, after));
    if (different.length > 0) faults.push(`the look changed: ${different.slice(0, 4).join(" ; ")}`);
  }
  const undone = store.undo();
  if (!undone.ok) faults.push(`undo refused: ${undone.error.message}`);
  else if (canonical(store.getDocument() as Document) !== startCanonical) faults.push(`undo gave another document`);
  return faults;
}

function runCases(renderer: () => RustRenderer, cases: Case[]): void {
  for (const testCase of cases) {
    if (testCase.fault) continue;
    const name = `${testCase.thing}: ${testCase.field}`;
    it(name, () => expect(checkCase(renderer(), testCase)).toEqual([]));
  }
}

function caseOf(cases: Case[], thing: string, field: string): Case {
  const found = cases.find((item) => item.thing === thing && item.field === field);
  if (!found) throw new Error(`no case ${thing}: ${field}`);
  return found;
}


const deleteToken = (idText: string, detach = true) => (document: Document): Act => {
  const made = deleteTokenCommand({ document, id: idText, detach });
  return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
};

const deleteNode = (idText: string) => (document: Document): Act => {
  const made = deleteNodeCommand({ document, pageId: "pg", id: idText });
  return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
};

function tokenCases(): Case[] {
  const cases: Case[] = [];
  const look = "same" as const;

  cases.push({
    thing: "variable", field: "layer token_bindings.fill", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: color("dtok-1", "brand") });
      box(store, { token_bindings: { fill: id("dtok-1") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-1", act: deleteToken("dtok-1"),
  });

  cases.push({
    thing: "variable", field: "component layer token_bindings.fill", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: color("dtok-2", "brand") });
      const comp = componentOf("dcmp-t", "Chip", "dct-root", [
        entry("dct-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dct-rect", "dct-root", [4, 4, 80, 24], { token_bindings: { fill: id("dtok-2") }, paint: { kind: "none" } }),
      ]);
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dct-inst", "dcmp-t");
      return store.getDocument() as Document;
    },
    gone: () => "dtok-2", act: deleteToken("dtok-2"),
  });

  cases.push({
    thing: "variable", field: "layer surface fill color_token", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: color("dtok-3", "brand", "#ff0000") });
      box(store, {
        paint: { kind: "none" },
        surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba, color_token: "dtok-3" } }] },
      });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-3", act: deleteToken("dtok-3"),
  });

  cases.push({
    thing: "variable", field: "layer surface stroke width_token", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: spacingToken("dtok-4", "line", 8) });
      box(store, {
        paint: { kind: "none" },
        surface: { strokes: [{ id: "s1", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba, width_token: "dtok-4" }] },
      });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-4", act: deleteToken("dtok-4"),
  });

  cases.push({
    thing: "variable", field: "layer surface shadow color_token", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: color("dtok-5", "brand", "#ff0000") });
      box(store, {
        paint: { kind: "none" },
        surface: { shadows: [{ id: "sh1", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 2, offset_y: 2, color: rgba, color_token: "dtok-5" }] },
      });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-5", act: deleteToken("dtok-5"),
  });

  cases.push({
    thing: "variable", field: "layer baseline_grid.typography_token_id", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: { id: id("dtok-6"), name: "type", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 14, line_height: 20, font_weight: 400 }, alias: null } });
      frame(store, "box", [10, 10, 80, 60], { baseline_grid: { offset: 0, step: 20, visible: true, typography_token_id: id("dtok-6") } });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-6", act: deleteToken("dtok-6"),
  });

  cases.push({
    thing: "variable", field: "another variable alias", look,
    build() {
      const store = start();
      put(store,
        { kind: "CreateToken", token: color("dtok-7-base", "base", "#ff0000") },
        { kind: "CreateToken", token: color("dtok-7-alias", "alias", "#ff0000", { alias: id("dtok-7-base") }) });
      box(store, { token_bindings: { fill: id("dtok-7-alias") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-7-base", act: deleteToken("dtok-7-base"),
  });

  cases.push({
    thing: "variable", field: "another variable mode value alias", look,
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dtok-col"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
        { kind: "CreateToken", token: color("dtok-8-base", "base", "#ff0000", { collection: id("dtok-col"), mode_values: { night: { value: "#00ff00" } } }) },
        { kind: "CreateToken", token: color("dtok-8-alias", "alias", "#ff0000", { collection: id("dtok-col"), alias: id("dtok-8-base"), mode_values: { night: { alias: "dtok-8-base" } } }) });
      frame(store, "darkframe", [0, 0, 200, 120], { modes: { "dtok-col": "night" } });
      put(store, { kind: "CreateNode", node: F.leaf("darkbox", "rect", "darkframe", [10, 10, 40, 30], { paint: { kind: "none" }, token_bindings: { fill: id("dtok-8-alias") } }), page_id: id("pg") });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-8-base", act: deleteToken("dtok-8-base"),
  });

  cases.push({
    thing: "variable", field: "another variable theme alias", look,
    build() {
      const store = start();
      put(store,
        { kind: "CreateToken", token: color("dtok-9-base", "base", "#ff0000") },
        { kind: "CreateToken", token: color("dtok-9-alias", "alias", "#ff0000", { modes: { dark: { alias: "dtok-9-base" } } }) });
      box(store, { token_bindings: { fill: id("dtok-9-alias") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-9-base", act: deleteToken("dtok-9-base"),
  });

  cases.push({
    thing: "variable", field: "saved style fill color_token", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: color("dtok-10", "brand", "#ff0000") });
      box(store);
      put(store,
        { kind: "CreateStyle", style: { id: id("dsty-t10"), name: "Card", kind: "appearance", fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba, color_token: "dtok-10" } }] } },
        { kind: "UpdateNode", id: id("box"), patch: { style: "dsty-t10" } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-10", act: deleteToken("dtok-10"),
  });

  cases.push({
    thing: "variable", field: "saved style stroke width_token", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: spacingToken("dtok-11", "line", 8) });
      box(store);
      put(store,
        { kind: "CreateStyle", style: { id: id("dsty-t11"), name: "Card", kind: "appearance", strokes: [{ id: "s1", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba, width_token: "dtok-11" }] } },
        { kind: "UpdateNode", id: id("box"), patch: { style: "dsty-t11" } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-11", act: deleteToken("dtok-11"),
  });

  cases.push({
    thing: "variable", field: "component variant token_bindings.fill", look,
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: color("dtok-12", "brand", "#ff0000") });
      const comp = componentOf("dcmp-t12", "Chip", "dc12-root", [
        entry("dc12-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dc12-rect", "dc12-root", [4, 4, 80, 24]),
      ], {
        variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
        variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "dc12-rect.token_bindings.fill": { token_id: "dtok-12" } } as never }],
      });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dc12-inst", "dcmp-t12", [0, 0], { variant: { tone: "b" } });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-12", act: deleteToken("dtok-12"),
  });

  cases.push({
    thing: "variable", field: "instance override token_bindings.fill", fault: true, look,
    build() {
      const store = start();
      put(store,
        { kind: "CreateToken", token: color("dtok-b13", "base", "#336699") },
        { kind: "CreateToken", token: color("dtok-13", "swap", "#ff0000") });
      const comp = componentOf("dcmp-t13", "Chip", "dc13-root", [
        entry("dc13-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dc13-rect", "dc13-root", [4, 4, 80, 24], { token_bindings: { fill: id("dtok-b13") }, paint: { kind: "none" } }),
      ], { overrides_whitelist: ["dc13-rect.token_bindings.fill"] });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dc13-inst", "dcmp-t13");
      put(store, { kind: "SetOverride", instance_id: id("dc13-inst"), key: "dc13-rect.token_bindings.fill", value: { token_id: "dtok-13" } } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "dtok-13", act: deleteToken("dtok-13"),
  });

  cases.push({
    thing: "variable", field: "instance override surface fill color_token", look: "same", fault: true,
    build() {
      const store = start();
      put(store,
        { kind: "CreateToken", token: color("dtok-base14", "base", "#336699") },
        { kind: "CreateToken", token: color("dtok-14", "swap", "#ff0000") });
      const comp = componentOf("dcmp-t14", "Chip", "dc14-root", [
        entry("dc14-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dc14-rect", "dc14-root", [4, 4, 80, 24], { token_bindings: { fill: id("dtok-base14") }, paint: { kind: "none" } }),
      ], { overrides_whitelist: ["dc14-rect.paint"] });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dc14-inst", "dcmp-t14");
      put(store, { kind: "SetOverride", instance_id: id("dc14-inst"), key: "dc14-rect.surface.fills", value: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba, color_token: "dtok-14" } }] } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "dtok-14", act: deleteToken("dtok-14"),
  });

  cases.push({
    thing: "variable", field: "instance variant_tokens axis", look: "same",
    build() {
      const store = start();
      put(store, { kind: "CreateToken", token: { id: id("dtok-15"), name: "tone", kind: { kind: "boolean" }, value: true, alias: null } });
      const comp = componentOf("dcmp-t15", "Chip", "dc15-root", [
        entry("dc15-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dc15-rect", "dc15-root", [4, 4, 80, 24], { paint: solid(20, 80, 160) }),
      ], {
        variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a", switch_on: "b" }],
        variants: [
          { combination: { tone: "a" }, properties: {} },
          { combination: { tone: "b" }, properties: { "dc15-rect.paint": { kind: "solid", r: 200, g: 20, b: 20, a: 255 } } },
        ],
      });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dc15-inst", "dcmp-t15");
      put(store, { kind: "UpdateNode", id: id("dc15-inst"), patch: { variant_tokens: { tone: "dtok-15" } } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dtok-15", act: deleteToken("dtok-15"),
  });

  return cases;
}

/**
 * A card with a chip inside: `dv-n` in the card is an instance of the chip. `bound` is what the chip's rectangle binds,
 * `lets` what the chip lets a copy change.
 */
function chipInCard(store: DocumentStore, lets: string[], rect: Record<string, unknown> = {}): void {
  const chip = componentOf("dv-chip", "Chip", "dv-root", [
    entry("dv-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
    entry("dv-rect", "dv-root", [4, 4, 80, 24], { paint: solid(), ...rect }),
  ], { overrides_whitelist: lets });
  put(store, { kind: "CreateComponent", component: chip });
  put(store, { kind: "CreateComponent", component: componentOf("dv-card", "Card", "dv-croot", [
    entry("dv-croot", null, [0, 0, 120, 60], { kind: "frame", paint: { kind: "none" } }),
    entry("dv-n", "dv-croot", [10, 10, 100, 40], { kind: "instance", component_ref: id("dv-chip"), paint: { kind: "none" } }),
  ]) });
}

const fillItem = (token: string) => [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba, color_token: token } }];
const set = (instanceId: string, key: string, value: unknown) => ({ kind: "SetOverride", instance_id: id(instanceId), key, value }) as Operation;
const numberToken = (idText: string, name: string, kind: "number" | "spacing" | "radius", value: number): Token =>
  ({ id: id(idText), name, kind: { kind }, value: kind === "number" ? value : { value, unit: "px" }, alias: null });

/** What a variant of a component holds under a variable on the items of its own fills, strokes and shadows. */
function variantItemCases(): Case[] {
  const cases: Case[] = [];
  const red = () => color("dv-red", "swap", "#ff0000");
  const stroke = (over: Record<string, unknown>) => [{ id: "s1", visible: true, thickness: 6, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba, ...over }];
  const gradient = [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [
    { id: "s0", offset: 0, color: rgba, color_token: "dv-red", color_opacity: 0.5 }, { id: "s1", offset: 1, color: rgba }] } } }];
  const rows: [string, string, unknown, Token][] = [
    ["fills", "dv-rect.surface.fills", fillItem("dv-red"), red()],
    ["gradient stop", "dv-rect.surface.fills", gradient, red()],
    ["strokes", "dv-rect.surface.strokes", stroke({ color_token: "dv-red" }), red()],
    ["stroke width", "dv-rect.surface.strokes", stroke({ thickness: 2, width_token: "dv-wide" }), numberToken("dv-wide", "line", "spacing", 8)],
    ["shadows", "dv-rect.surface.shadows", [{ id: "sh1", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 9, offset_y: 9, color: rgba, color_token: "dv-red" }], red()],
    ["fills of a layer two frames down", "dv-deep.surface.fills", fillItem("dv-red"), red()],
  ];
  for (const [name, key, value, token] of rows) {
    cases.push({
      thing: "variable", field: `component variant ${name}`, look: "same",
      build() {
        const store = start();
        put(store, { kind: "CreateToken", token });
        const comp = componentOf("dcmp-v", "Chip", "dv-root", [
          entry("dv-root", null, [0, 0, 100, 60], { kind: "frame", paint: { kind: "none" } }),
          entry("dv-rect", "dv-root", [4, 4, 80, 24]),
          entry("dv-outer", "dv-root", [4, 30, 80, 28], { kind: "frame", paint: { kind: "none" } }),
          entry("dv-deep", "dv-outer", [2, 2, 60, 20]),
        ], {
          variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
          variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { [key]: value } as never }],
        });
        put(store, { kind: "CreateComponent", component: comp });
        instance(store, "dv-inst", "dcmp-v", [10, 10], { variant: { tone: "b" } });
        return store.getDocument() as Document;
      },
      gone: () => token.id.value, act: deleteToken(token.id.value),
    });
  }
  return cases;
}

/** What an instance holds under a variable, in every place and for every kind of value. */
function instanceTokenCases(): Case[] {
  const cases: Case[] = [];
  const make = (field: string, token: Token, build: (store: DocumentStore) => void): void => {
    cases.push({
      thing: "variable", field, look: "same",
      build() {
        const store = start();
        put(store, { kind: "CreateToken", token });
        build(store);
        return store.getDocument() as Document;
      },
      gone: () => token.id.value, act: deleteToken(token.id.value),
    });
  };
  const red = () => color("dv-red", "swap", "#ff0000");
  // The main layer of a component may be named without its id.
  make("instance fill on the main layer, named without an id", red(), (store) => {
    chipInCard(store, ["surface.fills"]);
    instance(store, "dv-inst", "dv-chip");
    put(store, set("dv-inst", "surface.fills", fillItem("dv-red")));
  });
  const items: [string, string, unknown, Token][] = [
    ["fills", "surface.fills", fillItem("dv-red"), red()],
    ["strokes", "surface.strokes", [{ id: "s1", visible: true, thickness: 6, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba, color_token: "dv-red" }], red()],
    ["stroke width", "surface.strokes", [{ id: "s1", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba, width_token: "dv-wide" }], numberToken("dv-wide", "line", "spacing", 8)],
    ["shadows", "surface.shadows", [{ id: "sh1", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 9, offset_y: 9, color: rgba, color_token: "dv-red" }], red()],
  ];
  for (const [name, key, value, token] of items) {
    make(`instance override ${name}`, token, (store) => {
      chipInCard(store, ["dv-rect.paint"]);
      instance(store, "dv-inst", "dv-chip");
      put(store, set("dv-inst", `dv-rect.${key}`, value));
    });
    make(`nested instance override ${name}`, token, (store) => {
      chipInCard(store, ["dv-rect.paint"]);
      instance(store, "dv-inst", "dv-card");
      put(store, set("dv-inst", `dv-n/dv-rect.${key}`, value));
    });
    make(`instance inside a component ${name}`, token, (store) => {
      chipInCard(store, ["dv-rect.paint"]);
      put(store, set("dv-n", `dv-rect.${key}`, value));
      instance(store, "dv-inst", "dv-card");
    });
  }

  const own = () => color("dv-own", "base", "#336699");
  const bindings: [string, string, Token, Record<string, unknown>, Token[]][] = [
    ["fill", "fill", red(), { token_bindings: { fill: id("dv-own") } }, [own()]],
    ["fill over a plain layer", "fill", red(), {}, []],
    ["radius", "radius", numberToken("dv-round", "round", "radius", 12), {}, []],
    ["radius over a variable", "radius", numberToken("dv-round", "round", "radius", 12), { token_bindings: { radius: id("dv-less") } }, [numberToken("dv-less", "less", "radius", 2)]],
    ["width", "width", numberToken("dv-size", "size", "spacing", 40), {}, []],
  ];
  for (const [name, property, token, rect, more] of bindings) {
    const lets = [`dv-rect.token_bindings.${property}`];
    const value = { token_id: token.id.value };
    const tokens = (store: DocumentStore) => more.forEach((item) => put(store, { kind: "CreateToken", token: item }));
    make(`instance override binding ${name}`, token, (store) => {
      tokens(store);
      chipInCard(store, lets, rect);
      instance(store, "dv-inst", "dv-chip");
      put(store, set("dv-inst", `dv-rect.token_bindings.${property}`, value));
    });
    make(`nested instance override binding ${name}`, token, (store) => {
      tokens(store);
      chipInCard(store, lets, rect);
      instance(store, "dv-inst", "dv-card");
      put(store, set("dv-inst", `dv-n/dv-rect.token_bindings.${property}`, value));
    });
    make(`instance inside a component binding ${name}`, token, (store) => {
      tokens(store);
      chipInCard(store, lets, rect);
      put(store, set("dv-n", `dv-rect.token_bindings.${property}`, value));
      instance(store, "dv-inst", "dv-card");
    });
  }

  for (const [name, property, token] of [["fill", "fill", red()], ["opacity", "opacity", numberToken("dv-faded", "faded", "number", 0.4)]] as const) {
    make(`instance layer binding ${name}`, token, (store) => {
      chipInCard(store, []);
      instance(store, "dv-inst", "dv-chip");
      put(store, { kind: "BindToken", node_id: id("dv-inst"), property, token_id: token.id });
    });
  }

  const words = (): Token => ({ id: id("dv-words"), name: "words", kind: { kind: "text" }, value: "Hello there", alias: null });
  const no = (): Token => ({ id: id("dv-no"), name: "no", kind: { kind: "boolean" }, value: false, alias: null });
  const card = (store: DocumentStore): void => {
    put(store, { kind: "CreateComponent", component: componentOf("dv-label", "Label", "dv-lroot", [
      entry("dv-lroot", null, [0, 0, 160, 80], { kind: "frame", paint: { kind: "none" } }),
      entry("dv-text", "dv-lroot", [4, 4, 150, 24], { kind: "text", text: { characters: "Plain", font_id: PINNED_FONT_ID, font_size: 16 } }),
      entry("dv-dot", "dv-lroot", [60, 8, 20, 20], { paint: solid(200, 20, 20) }),
    ], {
      properties: [
        { id: "dv-say", name: "Say", type: "text", default: "Plain", targets: ["dv-text.text.characters"] },
        { id: "dv-show", name: "Dot", type: "boolean", default: true, targets: ["dv-dot.visible"] },
      ],
    }) });
    instance(store, "dv-inst", "dv-label");
  };
  make("instance text property", words(), (store) => {
    card(store);
    put(store, set("dv-inst", "dv-say", { token_id: "dv-words" }));
  });
  make("instance yes or no property", no(), (store) => {
    card(store);
    put(store, set("dv-inst", "dv-show", { token_id: "dv-no" }));
  });

  const typo: Token = { id: id("dv-type"), name: "type", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 28, line_height: 36, font_weight: 700 }, alias: null };
  const layers: [string, Token, Record<string, unknown>][] = [
    ["visible", no(), {}],
    ["characters", words(), {}],
    ["font_size", numberToken("dv-big", "big", "number", 28), {}],
    ["typography", typo, {}],
    ["gap", numberToken("dv-space", "space", "spacing", 24), { kind: "frame", paint: { kind: "none" }, layout: { kind: "row", gap: 2, padding: { top: 2, right: 2, bottom: 2, left: 2 }, align: "start" } }],
    ["rotation", numberToken("dv-turn", "turn", "number", 30), {}],
  ];
  for (const [property, token, over] of layers) {
    make(`instance override binding ${property} of a layer`, token, (store) => {
      const text = ["characters", "font_size", "typography"].includes(property);
      const gap = property === "gap";
      put(store, { kind: "CreateComponent", component: componentOf("dv-kind", "Kind", "dv-kroot", [
        entry("dv-kroot", null, [0, 0, 200, 80], { kind: "frame", paint: { kind: "none" } }),
        entry("dv-one", "dv-kroot", [4, 4, 150, 40], text ? { kind: "text", text: { characters: "Plain", font_id: PINNED_FONT_ID, font_size: 16 } } : over),
        ...(gap ? [entry("dv-a", "dv-one", [0, 0, 20, 20], { paint: solid() }), entry("dv-b", "dv-one", [30, 0, 20, 20], { paint: solid() })] : []),
      ], { overrides_whitelist: [`dv-one.token_bindings.${property}`] }) });
      instance(store, "dv-inst", "dv-kind");
      put(store, set("dv-inst", `dv-one.token_bindings.${property}`, { token_id: token.id.value }));
    });
  }

  make("component variant shadow", numberToken("dv-unused", "unused", "number", 1), (store) => {
    put(store, { kind: "DeleteToken", id: id("dv-unused") });
    put(store, { kind: "CreateToken", token: { id: id("dv-unused"), name: "glow", kind: { kind: "shadow" }, value: [{ id: "sh1", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 9, offset_y: 9, color: rgba }], alias: null } });
    put(store, { kind: "CreateComponent", component: componentOf("dv-vchip", "Chip", "dv-vroot", [
      entry("dv-vroot", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
      entry("dv-vrect", "dv-vroot", [4, 4, 80, 24], { paint: solid() }),
    ], {
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "dv-vrect.token_bindings.shadow": { token_id: "dv-unused" } } as never }],
    }) });
    instance(store, "dv-inst", "dv-vchip", [0, 0], { variant: { tone: "b" } });
  });

  // A shadow made from a variable takes its id from it: a name of an item, which names nothing.
  cases.at(-1)!.allowGone = [/surface\.shadows\[\d+\]\.id$/];

  return cases;
}

function collectionCases(): Case[] {
  const cases: Case[] = [];
  const delCollection = (idText: string) => (): Act => ({ ok: true, operations: [{ kind: "DeleteTokenCollection", id: id(idText), detach: true }] });

  cases.push({
    thing: "collection", field: "token collection",
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dcol-1"), name: "Theme" } },
        { kind: "CreateToken", token: color("dtok-c1", "brand", "#336699", { collection: id("dcol-1") }) });
      box(store, { token_bindings: { fill: id("dtok-c1") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    gone: () => "dcol-1", act: delCollection("dcol-1"),
  });

  cases.push({
    thing: "collection", field: "token mode_values key",
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dcol-2"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
        { kind: "CreateToken", token: color("dtok-c2", "brand", "#336699", { collection: id("dcol-2"), mode_values: { night: { value: "#ff0000" } } }) });
      box(store, { token_bindings: { fill: id("dtok-c2") }, paint: { kind: "none" }, modes: { "dcol-2": "night" } });
      return store.getDocument() as Document;
    },
    gone: () => "dcol-2", act: delCollection("dcol-2"),
  });

  cases.push({
    thing: "collection", field: "page modes key",
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dcol-3"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
        { kind: "CreateToken", token: color("dtok-c3", "brand", "#336699", { collection: id("dcol-3"), mode_values: { night: { value: "#ff0000" } } }) });
      box(store, { token_bindings: { fill: id("dtok-c3") }, paint: { kind: "none" } });
      put(store, { kind: "SetPageModes", id: id("pg"), modes: { "dcol-3": "night" } });
      return store.getDocument() as Document;
    },
    gone: () => "dcol-3", act: delCollection("dcol-3"),
  });

  cases.push({
    thing: "collection", field: "layer modes key",
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dcol-4"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
        { kind: "CreateToken", token: color("dtok-c4", "brand", "#336699", { collection: id("dcol-4"), mode_values: { night: { value: "#ff0000" } } }) });
      box(store, { token_bindings: { fill: id("dtok-c4") }, paint: { kind: "none" }, modes: { "dcol-4": "night" } });
      return store.getDocument() as Document;
    },
    gone: () => "dcol-4", act: delCollection("dcol-4"),
  });

  cases.push({
    thing: "collection", field: "component layer modes key",
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dcol-5"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
        { kind: "CreateToken", token: color("dtok-c5", "brand", "#336699", { collection: id("dcol-5"), mode_values: { night: { value: "#ff0000" } } }) });
      const comp = componentOf("dcmp-c5", "Chip", "dc5-root", [
        entry("dc5-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dc5-rect", "dc5-root", [4, 4, 80, 24], { token_bindings: { fill: id("dtok-c5") }, paint: { kind: "none" }, modes: { "dcol-5": "night" } }),
      ]);
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dc5-inst", "dcmp-c5");
      return store.getDocument() as Document;
    },
    gone: () => "dcol-5", act: delCollection("dcol-5"),
  });

  return cases;
}

function modeCases(): Case[] {
  const cases: Case[] = [];
  const dropMode = (collection: string, mode: string) => (document: Document): Act => {
    const found = (document.token_collections ?? []).find((item) => item.id.value === collection)!;
    const modes = (found.modes ?? []).filter((item) => item.id !== mode);
    return { ok: true, operations: [{ kind: "UpdateTokenCollection", id: id(collection), patch: { modes }, detach: true }] };
  };
  const baseCollection = (store: DocumentStore, col: string) =>
    put(store,
      { kind: "CreateTokenCollection", collection: { id: id(col), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
      { kind: "CreateToken", token: color(`${col}-tok`, "brand", "#336699", { collection: id(col), mode_values: { night: { value: "#ff0000" } } }) });

  cases.push({
    thing: "mode", field: "token mode_values key", look: "window",
    build() {
      const store = start();
      baseCollection(store, "dcol-m1");
      box(store, { token_bindings: { fill: id("dcol-m1-tok") }, paint: { kind: "none" }, modes: { "dcol-m1": "night" } });
      return store.getDocument() as Document;
    },
    gone: () => "night", act: dropMode("dcol-m1", "night"),
  });

  cases.push({
    thing: "mode", field: "page modes value", look: "window",
    build() {
      const store = start();
      baseCollection(store, "dcol-m2");
      box(store, { token_bindings: { fill: id("dcol-m2-tok") }, paint: { kind: "none" } });
      put(store, { kind: "SetPageModes", id: id("pg"), modes: { "dcol-m2": "night" } });
      return store.getDocument() as Document;
    },
    gone: () => "night", act: dropMode("dcol-m2", "night"),
  });

  cases.push({
    thing: "mode", field: "layer modes value", look: "window",
    build() {
      const store = start();
      baseCollection(store, "dcol-m3");
      box(store, { token_bindings: { fill: id("dcol-m3-tok") }, paint: { kind: "none" }, modes: { "dcol-m3": "night" } });
      return store.getDocument() as Document;
    },
    gone: () => "night", act: dropMode("dcol-m3", "night"),
  });

  cases.push({
    thing: "mode", field: "component layer modes value", look: "window",
    build() {
      const store = start();
      baseCollection(store, "dcol-m4");
      const comp = componentOf("dcmp-m4", "Chip", "dm4-root", [
        entry("dm4-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dm4-rect", "dm4-root", [4, 4, 80, 24], { token_bindings: { fill: id("dcol-m4-tok") }, paint: { kind: "none" }, modes: { "dcol-m4": "night" } }),
      ]);
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "dm4-inst", "dcmp-m4");
      return store.getDocument() as Document;
    },
    gone: () => "night", act: dropMode("dcol-m4", "night"),
  });

  return cases;
}

function styleCases(): Case[] {
  const cases: Case[] = [];
  const delStyle = (idText: string) => (): Act => ({ ok: true, operations: [{ kind: "DeleteStyle", id: id(idText), detach: true }] });
  const appearance = (idText: string): SavedStyle => ({
    id: id(idText), name: "Card", kind: "appearance",
    fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba } }],
  });

  cases.push({
    thing: "saved style", field: "layer style", look: "same",
    build() {
      const store = start();
      box(store);
      put(store, { kind: "CreateStyle", style: appearance("dsty-1") }, { kind: "UpdateNode", id: id("box"), patch: { style: "dsty-1" } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dsty-1", act: delStyle("dsty-1"),
  });

  cases.push({
    thing: "saved style", field: "layer effect_style", look: "same",
    build() {
      const store = start();
      box(store);
      const effect: SavedStyle = { id: id("dsty-2"), name: "Glow", kind: "effects", shadows: [{ id: "sh1", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 2, offset_y: 2, color: rgba }] };
      put(store, { kind: "CreateStyle", style: effect }, { kind: "UpdateNode", id: id("box"), patch: { effect_style: "dsty-2" } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dsty-2", act: delStyle("dsty-2"),
  });

  cases.push({
    thing: "saved style", field: "component layer style", look: "same",
    build() {
      const store = start();
      put(store, { kind: "CreateStyle", style: appearance("dsty-3") });
      const comp = componentOf("dcmp-s3", "Chip", "ds3-root", [
        entry("ds3-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("ds3-rect", "ds3-root", [4, 4, 80, 24], { style: "dsty-3" }),
      ]);
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "ds3-inst", "dcmp-s3");
      return store.getDocument() as Document;
    },
    gone: () => "dsty-3", act: delStyle("dsty-3"),
  });

  cases.push({
    thing: "saved style", field: "component layer effect_style", look: "same",
    build() {
      const store = start();
      const effect: SavedStyle = { id: id("dsty-4"), name: "Glow", kind: "effects", shadows: [{ id: "sh1", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 2, offset_y: 2, color: rgba }] };
      put(store, { kind: "CreateStyle", style: effect });
      const comp = componentOf("dcmp-s4", "Chip", "ds4-root", [
        entry("ds4-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("ds4-rect", "ds4-root", [4, 4, 80, 24], { effect_style: "dsty-4" }),
      ]);
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "ds4-inst", "dcmp-s4");
      return store.getDocument() as Document;
    },
    gone: () => "dsty-4", act: delStyle("dsty-4"),
  });

  cases.push({
    thing: "saved style", field: "instance override style value", fault: true, look: "same",
    build() {
      const store = start();
      box(store);
      put(store,
        { kind: "CreateStyle", style: appearance("dsty-5") },
        { kind: "CreateStyle", style: { ...appearance("dsty-own5"), name: "Own", fills: [{ id: "f2", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 20, b: 20, a: 255 } } }] } });
      const comp = componentOf("dcmp-s5", "Chip", "ds5-root", [
        entry("ds5-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("ds5-rect", "ds5-root", [4, 4, 80, 24], { style: "dsty-own5" }),
      ], { overrides_whitelist: ["ds5-rect.style"] });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "ds5-inst", "dcmp-s5");
      put(store, { kind: "SetOverride", instance_id: id("ds5-inst"), key: "ds5-rect.style", value: "dsty-5" } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "dsty-5", act: delStyle("dsty-5"),
  });

  return cases;
}

/** A saved style an instance chose for a layer of its component: what is left of it when the style is deleted. */
function instanceStyleCases(): Case[] {
  const cases: Case[] = [];
  const paintOf = (r: number) => [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r, g: 20, b: 20, a: 255 } } }];
  const shadow = [{ id: "sh1", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 9, offset_y: 9, color: rgba }];
  const kinds: [string, "style" | "effect_style", Record<string, unknown>, Record<string, unknown>][] = [
    ["fills", "style", { kind: "appearance", fills: paintOf(20) }, {}],
    ["fills over fills of the layer", "style", { kind: "appearance", fills: paintOf(20) }, { surface: { fills: paintOf(200), strokes: [{ id: "s1", visible: true, thickness: 6, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba }] } }],
    ["corner radius", "style", { kind: "appearance", fills: paintOf(20), corners: { radii: [12, 12, 12, 12], smooth: 0, proportion_lock: false } }, {}],
    ["shadows", "effect_style", { kind: "effects", shadows: shadow }, {}],
    ["fills on a rounded layer", "style", { kind: "appearance", fills: paintOf(20) }, { surface: { corners: { radii: [12, 12, 12, 12], smooth: 0, proportion_lock: false } } }],
  ];
  for (const [name, field, style, rect] of kinds) {
    const places: [string, (store: DocumentStore) => void][] = [
      ["", (store) => {
        chipInCard(store, [`dv-rect.${field}`], rect);
        instance(store, "dv-inst", "dv-chip");
        put(store, set("dv-inst", `dv-rect.${field}`, "dv-style"));
      }],
      ["nested ", (store) => {
        chipInCard(store, [`dv-rect.${field}`], rect);
        instance(store, "dv-inst", "dv-card");
        put(store, set("dv-inst", `dv-n/dv-rect.${field}`, "dv-style"));
      }],
      ["inner ", (store) => {
        chipInCard(store, [`dv-rect.${field}`], rect);
        put(store, set("dv-n", `dv-rect.${field}`, "dv-style"));
        instance(store, "dv-inst", "dv-card");
      }],
    ];
    for (const [place, build] of places) {
      cases.push({
        thing: "saved style", field: `${place}instance override ${name}`, look: "same",
        build() {
          const store = start();
          put(store, { kind: "CreateStyle", style: { id: id("dv-style"), name: "Swap", ...style } as SavedStyle });
          build(store);
          return store.getDocument() as Document;
        },
        gone: () => "dv-style", act: () => ({ ok: true, operations: [{ kind: "DeleteStyle", id: id("dv-style"), detach: true }] }),
      });
    }
  }
  cases.push({
    thing: "saved style", field: "instance layer style", look: "same",
    build() {
      const store = start();
      chipInCard(store, []);
      instance(store, "dv-inst", "dv-chip");
      put(store,
        { kind: "CreateStyle", style: { id: id("dv-style"), name: "Swap", kind: "appearance", fills: paintOf(20) } as SavedStyle },
        { kind: "UpdateNode", id: id("dv-inst"), patch: { style: "dv-style" } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dv-style", act: () => ({ ok: true, operations: [{ kind: "DeleteStyle", id: id("dv-style"), detach: true }] }),
  });
  return cases;
}

function rangeCases(): Case[] {
  const cases: Case[] = [];
  const delRange = (idText: string) => (): Act => ({ ok: true, operations: [{ kind: "DeleteBreakpoint", id: id(idText) }] });
  cases.push({
    thing: "width range", field: "layer width_overrides range_ids", look: "window",
    build() {
      const store = start();
      box(store);
      put(store,
        { kind: "DefineBreakpoint", breakpoint: { id: id("drng-1"), name: "Narrow", min_width: 0, max_width: 600 } },
        { kind: "SetWidthOverride", id: id("box"), range_ids: [id("drng-1")], set: { size: { width: 33 } } });
      return store.getDocument() as Document;
    },
    gone: () => "drng-1", act: delRange("drng-1"),
  });

  cases.push({
    thing: "width range", field: "component layer width_overrides range_ids", look: "window",
    build() {
      const store = start();
      put(store, { kind: "DefineBreakpoint", breakpoint: { id: id("drng-2"), name: "Narrow", min_width: 0, max_width: 600 } });
      const comp = componentOf("dcmp-r2", "Chip", "dr2-root", [
        entry("dr2-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("dr2-rect", "dr2-root", [4, 4, 80, 24]),
      ]);
      put(store, { kind: "CreateComponent", component: comp });
      put(store, { kind: "SetWidthOverride", id: id("dr2-rect"), range_ids: [id("drng-2")], set: { size: { width: 33 } } });
      instance(store, "dr2-inst", "dcmp-r2");
      return store.getDocument() as Document;
    },
    gone: () => "drng-2", act: delRange("drng-2"),
  });
  return cases;
}

function pageCases(): Case[] {
  const cases: Case[] = [];
  const delPage = (pageId: string) => (document: Document): Act => {
    const made = deletePageCommand({ document, pageId });
    return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
  };
  cases.push({
    thing: "page", field: "page sections frame_ids", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreatePage", id: id("dpg-2"), name: "Second" });
      frame(store, "dpk1", [400, 0, 100, 80]);
      frame(store, "dp1-frame", [0, 0, 200, 120], {}, null);
      // Move the frame to the second page so that the section on page two names a deleted page's layer.
      put(store, { kind: "MoveNodeToPage", id: id("dp1-frame"), page_id: id("dpg-2"), remove_links: true } as Operation);
      put(store, { kind: "CreateSection", page_id: id("dpg-2"), id: id("dsec-1"), name: "Top", frame_ids: [id("dp1-frame")] });
      return store.getDocument() as Document;
    },
    gone: () => "dp1-frame", act: delPage("dpg-2"),
  });
  return cases;
}

function layerCases(): Case[] {
  const cases: Case[] = [];
  cases.push({
    thing: "layer", field: "page section frame_ids", look: "window",
    build() {
      const store = start();
      frame(store, "dlk1", [400, 0, 100, 80]);
      frame(store, "dl-1", [0, 0, 200, 120]);
      put(store, { kind: "CreateSection", page_id: id("pg"), id: id("dsec-2"), name: "Top", frame_ids: [id("dl-1")] });
      return store.getDocument() as Document;
    },
    gone: () => "dl-1", act: deleteNode("dl-1"),
  });

  cases.push({
    thing: "layer", field: "prototype link target_frame_id", look: "window",
    allowGone: [/prototype\.links\[\d+\]\.target_frame_id/],
    build() {
      const store = start();
      frame(store, "dl-2-source", [0, 0, 200, 120]);
      frame(store, "dl-2-target", [220, 0, 200, 120]);
      put(store, { kind: "CreatePrototypeLink", page_id: id("pg"), id: id("dlink-1"), source_node_id: id("dl-2-source"), trigger: "click", target_frame_id: id("dl-2-target") });
      return store.getDocument() as Document;
    },
    gone: () => "dl-2-target", act: deleteNode("dl-2-target"),
  });

  cases.push({
    thing: "layer", field: "prototype link source_node_id", look: "window",
    build() {
      const store = start();
      frame(store, "dl-3-source", [0, 0, 200, 120]);
      frame(store, "dl-3-target", [220, 0, 200, 120]);
      put(store, { kind: "CreatePrototypeLink", page_id: id("pg"), id: id("dlink-2"), source_node_id: id("dl-3-source"), trigger: "click", target_frame_id: id("dl-3-target") });
      return store.getDocument() as Document;
    },
    gone: () => "dl-3-source", act: deleteNode("dl-3-source"),
  });

  cases.push({
    thing: "layer", field: "prototype start_frame_id", look: "window",
    build() {
      const store = start();
      frame(store, "dlk4", [400, 0, 100, 80]);
      frame(store, "dl-4", [0, 0, 200, 120]);
      put(store, { kind: "SetPrototypeStartFrame", page_id: id("pg"), frame_id: id("dl-4") });
      return store.getDocument() as Document;
    },
    gone: () => "dl-4", act: deleteNode("dl-4"),
  });

  cases.push({
    thing: "layer", field: "prototype link variant_change instance_node_id", look: "window",
    build() {
      const store = start();
      const comp = componentOf("dcmp-l5", "Chip", "dl5-root", [entry("dl5-root", null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } })], {
        variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
        variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: {} }],
      });
      put(store, { kind: "CreateComponent", component: comp });
      frame(store, "dl5-source", [0, 0, 200, 120]);
      put(store, { kind: "CreateNode", node: F.leaf("dl5-hot", "rect", "dl5-source", [190, 10, 20, 20], { paint: solid() }), page_id: id("pg") });
      instance(store, "dl5-inst", "dcmp-l5", [10, 10], { parent_id: id("dl5-source") } as never);
      put(store, { kind: "CreatePrototypeLink", page_id: id("pg"), id: id("dlink-3"), source_node_id: id("dl5-hot"), trigger: "click", target_frame_id: id("dl5-source"), action: "set_variant", variant_change: { instance_node_id: id("dl5-inst"), values: { tone: "b" } } } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "dl5-inst", act: deleteNode("dl5-inst"),
  });

  cases.push({
    thing: "layer", field: "quality review node_id", look: "window",
    // Kept on purpose: undo brings the layer back under the same id, and the mark with it. No list or count shows it.
    allowGone: [/^quality_reviews\[\d+\]\.node_id/],
    build() {
      const store = start();
      frame(store, "dlqk", [400, 0, 100, 80]);
      box(store);
      put(store, { kind: "SetQualityReview", rule: "contrast", node_id: id("box"), fingerprint: "f", actor: "a", at: "2026-12-21T00:00:00Z" });
      return store.getDocument() as Document;
    },
    gone: () => "box", act: deleteNode("box"),
  });

  cases.push({
    thing: "layer", field: "mask mask_id", look: "window",
    build() {
      const store = start();
      box(store, { paint: { kind: "none" } });
      put(store, { kind: "CreateNode", node: F.leaf("dl-mask", "rect", null, [0, 0, 50, 50], { paint: solid() }), page_id: id("pg") });
      put(store, { kind: "UpdateNode", id: id("box"), patch: { surface: { mask: { kind: "alpha", mask_id: "dl-mask" } } } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dl-mask", act: deleteNode("dl-mask"), refuses: true,
  });

  return cases;
}

function fontCases(): Case[] {
  const cases: Case[] = [];
  const sha = "ab".repeat(32);
  const face = `font:${sha}@400`;
  const font = { sha256: sha, family: "Mine Sans", name: "MineSans-Regular.ttf", weight: 400, license: "OFL", source: { kind: "file" as const } };
  const delFont = (): Act => ({ ok: true, operations: [{ kind: "RemoveProjectFont", sha256: sha }] });
  const fontAct = (): Act => delFont();

  cases.push({
    thing: "project font", field: "layer text font_id", look: "window",
    build() {
      const store = start();
      put(store, { kind: "AddProjectFont", font });
      put(store, { kind: "CreateNode", node: F.leaf("df-text", "text", null, [10, 10, 160, 30], { text: { characters: "Hello", font_size: 14, font_id: face }, paint: solid(0, 0, 0) }), page_id: id("pg") });
      return store.getDocument() as Document;
    },
    gone: () => sha, act: fontAct, refuses: true,
  });

  cases.push({
    thing: "project font", field: "instance override font_id", look: "window",
    build() {
      const store = start();
      put(store, { kind: "AddProjectFont", font });
      const comp = componentOf("dcmp-f2", "Chip", "df2-root", [
        entry("df2-root", null, [0, 0, 160, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("df2-text", "df2-root", [4, 4, 150, 30], { kind: "text", text: { characters: "Hello", font_size: 14, font_id: PINNED_FONT_ID }, paint: solid(0, 0, 0) }),
      ], { overrides_whitelist: ["df2-text.text"] });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "df2-inst", "dcmp-f2");
      put(store, { kind: "SetOverride", instance_id: id("df2-inst"), key: "df2-text.text", value: { characters: "Hello", font_size: 16, font_id: face } } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => sha, act: fontAct, refuses: true,
  });

  cases.push({
    thing: "project font", field: "component variant font_id", look: "window",
    build() {
      const store = start();
      put(store, { kind: "AddProjectFont", font });
      const comp = componentOf("dcmp-f3", "Chip", "df3-root", [
        entry("df3-root", null, [0, 0, 160, 40], { kind: "frame", paint: { kind: "none" } }),
        entry("df3-text", "df3-root", [4, 4, 150, 30], { kind: "text", text: { characters: "Hello", font_size: 14, font_id: PINNED_FONT_ID }, paint: solid(0, 0, 0) }),
      ], {
        variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
        variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "df3-text.text": { characters: "Hello", font_size: 14, font_id: face } } as never }],
      });
      put(store, { kind: "CreateComponent", component: comp });
      instance(store, "df3-inst", "dcmp-f3", [0, 0], { variant: { tone: "b" } });
      return store.getDocument() as Document;
    },
    gone: () => sha, act: fontAct, refuses: true,
  });

  cases.push({
    thing: "project font", field: "typography token mode value", look: "window",
    build() {
      const store = start();
      put(store, { kind: "AddProjectFont", font });
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dcol-f4"), name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } },
        { kind: "CreateToken", token: { id: id("dtok-f4"), name: "type", kind: { kind: "typography" }, value: { font_family: "Inter", font_size: 14, line_height: 20, font_weight: 400 }, alias: null, collection: id("dcol-f4"), mode_values: { night: { value: { font_family: "Mine Sans", font_size: 14, line_height: 20, font_weight: 400 } } } } });
      frame(store, "df4-frame", [0, 0, 200, 120], { modes: { "dcol-f4": "night" } });
      put(store, { kind: "CreateNode", node: F.leaf("df4-text", "text", "df4-frame", [10, 10, 150, 30], { text: { characters: "Hello", font_size: 14, font_id: PINNED_FONT_ID }, paint: solid(0, 0, 0), token_bindings: { typography: id("dtok-f4") } }), page_id: id("pg") });
      return store.getDocument() as Document;
    },
    gone: () => sha, act: fontAct, refuses: true,
  });

  return cases;
}

describe.skipIf(!F.hasWasm)("delete truth, part 1: what names a deleted thing", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  describe("variables", () => runCases(() => renderer, tokenCases()));
  describe("variables in variants", () => runCases(() => renderer, variantItemCases()));
  describe("variables in instances", () => runCases(() => renderer, instanceTokenCases()));
  describe("collections", () => runCases(() => renderer, collectionCases()));
  describe("modes", () => runCases(() => renderer, modeCases()));
  describe("saved styles", () => runCases(() => renderer, styleCases()));
  describe("saved styles in instances", () => runCases(() => renderer, instanceStyleCases()));
  describe("width ranges", () => runCases(() => renderer, rangeCases()));
  describe("pages", () => runCases(() => renderer, pageCases()));
  describe("layers", () => runCases(() => renderer, layerCases()));
  describe("project fonts", () => runCases(() => renderer, fontCases()));
});

const delComp = (componentId: string) => (document: Document): Act => {
  const made = deleteComponentCommand({ document, componentId, action: "detach-and-delete" });
  return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
};

const simpleComp = (idText: string, name: string, root: string, over: Partial<Component> = {}): Component =>
  componentOf(idText, name, root, [
    entry(root, null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
    entry(`${root}-rect`, root, [4, 4, 80, 24], { name: "Body" }),
  ], over);

function componentCases(): Case[] {
  const cases: Case[] = [];
  const base = (store: DocumentStore, comp: Component) => put(store, { kind: "CreateComponent", component: comp });

  cases.push({
    thing: "component", field: "page instance component_ref", look: "same",
    build() {
      const store = start();
      frame(store, "dck1", [400, 0, 60, 40]);
      base(store, simpleComp("dcmp-c1", "Chip", "dc1"));
      instance(store, "dc1-inst", "dcmp-c1");
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c1", act: delComp("dcmp-c1"),
  });

  cases.push({
    thing: "component", field: "instance inside component component_ref", refuses: true,
    build() {
      const store = start();
      base(store, simpleComp("dcmp-c2", "Chip", "dc2"));
      base(store, componentOf("dcmp-c2-host", "Host", "dc2-h", [
        entry("dc2-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dc2-h-inst", "instance", "dc2-h", [4, 4, 100, 40], { component_ref: id("dcmp-c2"), paint: { kind: "none" } }),
      ]));
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c2", act: delComp("dcmp-c2"),
  });

  cases.push({
    thing: "component", field: "component property default", refuses: true,
    build() {
      const store = start();
      base(store, simpleComp("dcmp-c3", "Chip", "dc3"));
      base(store, simpleComp("dcmp-c3-other", "Other", "dc3o"));
      base(store, componentOf("dcmp-c3-host", "Host", "dc3-h", [
        entry("dc3-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dc3-h-inst", "instance", "dc3-h", [4, 4, 100, 40], { component_ref: id("dcmp-c3-other"), paint: { kind: "none" } }),
      ], {
        properties: [{ id: "p-swap", name: "Swap", type: "instance", default: "dcmp-c3", targets: ["dc3-h-inst.component"] }],
      }));
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c3", act: delComp("dcmp-c3"),
  });

  cases.push({
    thing: "component", field: "slot allowed_components", refuses: true,
    build() {
      const store = start();
      base(store, simpleComp("dcmp-c4", "Chip", "dc4"));
      base(store, componentOf("dcmp-c4-host", "Host", "dc4-h", [
        entry("dc4-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        entry("dc4-body", "dc4-h", [4, 4, 140, 40], { kind: "frame" }),
      ], {
        slots: [{ id: "sl4", name: "Content", node_id: id("dc4-body"), allowed_kinds: ["instance"], allowed_components: [id("dcmp-c4")] }],
      }));
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c4", act: delComp("dcmp-c4"),
  });

  cases.push({
    thing: "component", field: "slot preferred", look: "same",
    build() {
      const store = start();
      frame(store, "dck5", [400, 0, 60, 40]);
      base(store, simpleComp("dcmp-c5", "Chip", "dc5"));
      base(store, simpleComp("dcmp-alt5", "Other", "dc5o"));
      base(store, componentOf("dcmp-host5", "Host", "dc5-h", [
        entry("dc5-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        entry("dc5-body", "dc5-h", [4, 4, 140, 40], { kind: "frame" }),
      ], {
        slots: [{ id: "sl5", name: "Content", node_id: id("dc5-body"), allowed_kinds: ["instance"], allowed_components: [id("dcmp-alt5")], preferred: [id("dcmp-c5")] }],
      }));
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c5", act: delComp("dcmp-c5"),
  });

  cases.push({
    thing: "component", field: "property preferred", look: "same",
    build() {
      const store = start();
      frame(store, "dck6", [400, 0, 60, 40]);
      base(store, simpleComp("dcmp-c6", "Chip", "dc6"));
      base(store, simpleComp("dcmp-alt6", "Other", "dc6o"));
      base(store, componentOf("dcmp-host6", "Host", "dc6-h", [
        entry("dc6-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dc6-h-inst", "instance", "dc6-h", [4, 4, 100, 40], { component_ref: id("dcmp-alt6"), paint: { kind: "none" } }),
      ], {
        properties: [{ id: "p-kind", name: "Kind", type: "instance", default: "dcmp-alt6", targets: ["dc6-h-inst.component"], preferred: ["dcmp-c6"] }],
      }));
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c6", act: delComp("dcmp-c6"),
  });

  cases.push({
    thing: "component", field: "page instance override value", refuses: true,
    build() {
      const store = start();
      base(store, simpleComp("dcmp-c7", "Chip", "dc7"));
      base(store, simpleComp("dcmp-c7-other", "Other", "dc7o"));
      base(store, componentOf("dcmp-c7-host", "Host", "dc7-h", [
        entry("dc7-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dc7-h-inst", "instance", "dc7-h", [4, 4, 100, 40], { component_ref: id("dcmp-c7-other"), paint: { kind: "none" } }),
      ], {
        properties: [{ id: "p-kind7", name: "Kind", type: "instance", default: "dcmp-c7-other", targets: ["dc7-h-inst.component"] }],
      }));
      instance(store, "dc7-pg-inst", "dcmp-c7-host");
      put(store, { kind: "SetOverride", instance_id: id("dc7-pg-inst"), key: "p-kind7", value: "dcmp-c7" } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c7", act: delComp("dcmp-c7"),
  });

  cases.push({
    thing: "component", field: "component instance override value", refuses: true,
    build() {
      const store = start();
      base(store, simpleComp("dcmp-c8", "Chip", "dc8"));
      base(store, simpleComp("dcmp-c5-x", "Other", "dc8x"));
      const host = componentOf("dcmp-c8-host", "Host", "dc8-h", [
        entry("dc8-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dc8-h-inst", "instance", "dc8-h", [4, 4, 100, 40], { component_ref: id("dcmp-c8-x"), paint: { kind: "none" }, overrides: { "p-kind8": "dcmp-c8" } }),
      ], {
        properties: [{ id: "p-kind8", name: "Kind", type: "instance", default: "dcmp-c8", targets: ["dc8-h-inst.component"] }],
      });
      base(store, host);
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c8", act: delComp("dcmp-c8"),
  });

  cases.push({
    thing: "component", field: "component set member component_id", refuses: true,
    build() {
      const store = start();
      base(store, simpleComp("dcmp-c10", "Chip", "dc10"));
      base(store, simpleComp("dcmp-c10-other", "Other", "dc10o"));
      put(store, { kind: "CreateComponentSet", set: { id: id("dset-c10"), name: "Chips", axes: [{ name: "size", values: ["Small", "Big"] }], members: [{ component_id: id("dcmp-c10"), values: ["Small"] }, { component_id: id("dcmp-c10-other"), values: ["Big"] }] } });
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-c10", act: delComp("dcmp-c10"),
  });

  return cases;
}

function buildVariants(store: DocumentStore, prefix: string, over: { widthAxis?: string } = {}): void {
  const make = (n: number, colorRgba: { r: number; g: number; b: number; a: number }) => componentOf(`dcmp-${prefix}${n}`, `Chip ${n}`, `d${prefix}${n}`, [
    entry(`d${prefix}${n}`, null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
    entry(`d${prefix}${n}-rect`, `d${prefix}${n}`, [4, 4, 80, 24], { paint: { kind: "solid", ...colorRgba } }),
  ]);
  put(store, { kind: "CreateComponent", component: make(1, { r: 20, g: 80, b: 160, a: 255 }) });
  put(store, { kind: "CreateComponent", component: make(2, { r: 200, g: 20, b: 20, a: 255 }) });
  const width = over.widthAxis;
  put(store, { kind: "CreateComponentSet", set: { id: id(`dset-${prefix}`), name: `Chips ${prefix}`, axes: [{ name: width ? "byWidth" : "size", values: width ? ["Narrow", "Wide"] : ["Small", "Big"] }], ...(width ? { width_axis: "byWidth" } : {}), members: [{ component_id: id(`dcmp-${prefix}1`), values: [width ? "Narrow" : "Small"] }, { component_id: id(`dcmp-${prefix}2`), values: [width ? "Wide" : "Big"] }] } });
}

const delVariant = (idText: string) => (): Act => ({ ok: true, operations: [{ kind: "DeleteComponent", id: id(idText), confirm: true }] });

function variantCases(): Case[] {
  const cases: Case[] = [];

  cases.push({
    thing: "variant", field: "page instance component_ref", look: "window",
    build() {
      const store = start();
      buildVariants(store, "v1");
      instance(store, "dv1-inst", "dcmp-v12", [0, 0], { variant: { size: "Big" } });
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v12", act: delVariant("dcmp-v12"),
  });

  cases.push({
    thing: "variant", field: "component instance component_ref", look: "window",
    build() {
      const store = start();
      buildVariants(store, "v2");
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-v2-host", "Host", "dv2-h", [
        entry("dv2-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dv2-h-inst", "instance", "dv2-h", [4, 4, 100, 40], { component_ref: id("dcmp-v22"), paint: { kind: "none" } }),
      ]) });
      instance(store, "dv2-pg-inst", "dcmp-v2-host");
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v22", act: delVariant("dcmp-v22"),
  });

  cases.push({
    thing: "variant", field: "component property default", refuses: true,
    build() {
      const store = start();
      buildVariants(store, "v3");
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-v3-host", "Host", "dv3-h", [
        entry("dv3-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dv3-h-inst", "instance", "dv3-h", [4, 4, 100, 40], { component_ref: id("dcmp-v31"), paint: { kind: "none" } }),
      ], { properties: [{ id: "p-swap3", name: "Swap", type: "instance", default: "dcmp-v32", targets: ["dv3-h-inst.component"] }] }) });
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v32", act: delVariant("dcmp-v32"),
  });

  cases.push({
    thing: "variant", field: "slot allowed_components", refuses: true,
    build() {
      const store = start();
      buildVariants(store, "v4");
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-v4-host", "Host", "dv4-h", [
        entry("dv4-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        entry("dv4-body", "dv4-h", [4, 4, 140, 40], { kind: "frame" }),
      ], { slots: [{ id: "slv4", name: "Content", node_id: id("dv4-body"), allowed_kinds: ["instance"], allowed_components: [id("dcmp-v42")] }] }) });
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v42", act: delVariant("dcmp-v42"),
  });

  cases.push({
    thing: "variant", field: "property preferred", look: "same",
    build() {
      const store = start();
      frame(store, "dvk5", [400, 0, 60, 40]);
      buildVariants(store, "v5");
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-v5-host", "Host", "dv5-h", [
        entry("dv5-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dv5-h-inst", "instance", "dv5-h", [4, 4, 100, 40], { component_ref: id("dcmp-v51"), paint: { kind: "none" } }),
      ], { properties: [{ id: "p-kind5", name: "Kind", type: "instance", default: "dcmp-v51", targets: ["dv5-h-inst.component"], preferred: ["dcmp-v52"] }] }) });
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v52", act: delVariant("dcmp-v52"),
  });

  cases.push({
    thing: "variant", field: "slot preferred", look: "same",
    build() {
      const store = start();
      frame(store, "dvk6", [400, 0, 60, 40]);
      buildVariants(store, "v6");
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-v6-host", "Host", "dv6-h", [
        entry("dv6-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        entry("dv6-body", "dv6-h", [4, 4, 140, 40], { kind: "frame" }),
      ], { slots: [{ id: "slv6", name: "Content", node_id: id("dv6-body"), allowed_kinds: ["instance"], allowed_components: [id("dcmp-v61")], preferred: [id("dcmp-v62")] }] }) });
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v62", act: delVariant("dcmp-v62"),
  });

  cases.push({
    thing: "variant", field: "page instance override value", refuses: true,
    build() {
      const store = start();
      buildVariants(store, "v7");
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-v7-host", "Host", "dv7-h", [
        entry("dv7-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dv7-h-inst", "instance", "dv7-h", [4, 4, 100, 40], { component_ref: id("dcmp-v71"), paint: { kind: "none" } }),
      ], { properties: [{ id: "p-kind7", name: "Kind", type: "instance", default: "dcmp-v71", targets: ["dv7-h-inst.component"] }] }) });
      instance(store, "dv7-pg-inst", "dcmp-v7-host");
      put(store, { kind: "SetOverride", instance_id: id("dv7-pg-inst"), key: "p-kind7", value: "dcmp-v72" } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "dcmp-v72", act: delVariant("dcmp-v72"),
  });

  return cases;
}

function setCases(): Case[] {
  const cases: Case[] = [];
  const takeApart = (idText: string) => (): Act => ({ ok: true, operations: [{ kind: "DeleteComponentSet", id: id(idText), confirm: true }] });

  cases.push({
    thing: "set", field: "instance variant resting values", look: "window",
    build() {
      const store = start();
      frame(store, "dsk1", [400, 0, 60, 40]);
      buildVariants(store, "s1");
      instance(store, "ds1-inst", "dcmp-s11", [0, 0], { variant: { size: "Small" } });
      return store.getDocument() as Document;
    },
    gone: () => "dset-s1", act: takeApart("dset-s1"),
  });

  cases.push({
    thing: "set", field: "width_axis value names range", look: "same",
    build() {
      const store = start();
      frame(store, "dsk2", [400, 0, 60, 40]);
      put(store, { kind: "DefineBreakpoint", breakpoint: { id: id("drng-s2"), name: "Narrow", min_width: 0, max_width: 600 } });
      buildVariants(store, "s2", { widthAxis: "Narrow" });
      return store.getDocument() as Document;
    },
    gone: () => "dset-s2", act: takeApart("dset-s2"),
  });
  return cases;
}

function propertyCases(): Case[] {
  const cases: Case[] = [];
  const propComp = (prefix: string, over: Partial<Component> = {}): Component =>
    componentOf(`dcmp-prop${prefix}`, "Card", `d${prefix}`, [
      entry(`d${prefix}`, null, [0, 0, 120, 60], { kind: "frame", paint: { kind: "none" } }),
      entry(`d${prefix}-rect`, `d${prefix}`, [4, 4, 100, 40], { visible: true }),
    ], { properties: [{ id: `p-${prefix}`, name: "Show", type: "boolean", default: true, targets: [`d${prefix}-rect.visible`] }], ...over });
  const removeProp = (componentId: string, key: string) => (document: Document): Act => {
    const component = document.components.find((item) => item.id.value === componentId)!;
    return { ok: true, operations: removeProperty(document, component, key), retryWithConfirm: true };
  };

  cases.push({
    thing: "property", field: "page instance override key", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: propComp("p1") });
      instance(store, "dp1-inst", "dcmp-propp1");
      put(store, { kind: "SetOverride", instance_id: id("dp1-inst"), key: "p-p1", value: false } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "p-p1", act: removeProp("dcmp-propp1", "p-p1"),
  });

  cases.push({
    thing: "property", field: "component instance override key", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: propComp("p2") });
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-hostp2", "Host", "dp2-h", [
        entry("dp2-h", null, [0, 0, 160, 60], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dp2-h-inst", "instance", "dp2-h", [4, 4, 120, 60], { component_ref: id("dcmp-propp2"), paint: { kind: "none" }, overrides: { "p-p2": false } }),
      ]) });
      instance(store, "dp2-pg-inst", "dcmp-hostp2");
      return store.getDocument() as Document;
    },
    gone: () => "p-p2", act: removeProp("dcmp-propp2", "p-p2"),
  });

  cases.push({
    thing: "property", field: "variant properties key target", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: propComp("p3", {
        variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
        variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "dp3-rect.visible": false } }],
      }) });
      instance(store, "dp3-inst", "dcmp-propp3");
      return store.getDocument() as Document;
    },
    gone: () => "p-p3", act: removeProp("dcmp-propp3", "p-p3"),
  });

  return cases;
}

function slotCases(): Case[] {
  const cases: Case[] = [];
  const slotComp = (prefix: string): Component =>
    componentOf(`dcmp-${prefix}`, "Card", `d${prefix}`, [
      entry(`d${prefix}`, null, [0, 0, 160, 100], { kind: "frame", paint: { kind: "none" } }),
      entry(`d${prefix}-body`, `d${prefix}`, [8, 8, 140, 60], { kind: "frame", paint: { kind: "none" } }),
    ], { slots: [{ id: `sl-${prefix}`, name: "Content", node_id: id(`d${prefix}-body`), allowed_kinds: ["rect", "frame"], min: 0, max: 2 }] });
  const dropSlot = (componentId: string, keep: boolean) => (document: Document): Act => {
    const component = document.components.find((item) => item.id.value === componentId)!;
    return { ok: true, operations: [{ ...slotsOperation(component, []), confirm: true, keep_content: keep } as Operation] };
  };

  cases.push({
    thing: "slot", field: "instance content node.slot", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: slotComp("l1") });
      instance(store, "dsl1-inst", "dcmp-l1");
      put(store, { kind: "CreateNode", node: F.leaf("dsl1-content", "rect", "dsl1-inst", [20, 20, 40, 30], { paint: solid(), slot: "sl-l1" }), page_id: id("pg") });
      return store.getDocument() as Document;
    },
    gone: () => "sl-l1", act: dropSlot("dcmp-l1", true),
  });

  cases.push({
    thing: "slot", field: "instance content removed with node.slot", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: slotComp("l2") });
      instance(store, "dsl2-inst", "dcmp-l2");
      put(store, { kind: "CreateNode", node: F.leaf("dsl2-content", "rect", "dsl2-inst", [20, 20, 40, 30], { paint: solid(), slot: "sl-l2" }), page_id: id("pg") });
      return store.getDocument() as Document;
    },
    gone: () => "sl-l2", act: dropSlot("dcmp-l2", false),
  });

  cases.push({
    thing: "slot", field: "component content node.slot", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: slotComp("l3") });
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-sl3-host", "Host", "dsl3-h", [
        entry("dsl3-h", null, [0, 0, 160, 100], { kind: "frame", paint: { kind: "none" } }),
        F.leaf("dsl3-inst", "instance", "dsl3-h", [8, 8, 160, 100], { component_ref: id("dcmp-l3"), paint: { kind: "none" } }),
        F.leaf("dsl3-content", "rect", "dsl3-inst", [20, 20, 40, 30], { paint: solid(), slot: "sl-l3" }),
      ]) });
      instance(store, "dsl3-pg-inst", "dcmp-sl3-host");
      return store.getDocument() as Document;
    },
    gone: () => "sl-l3", act: dropSlot("dcmp-l3", true),
  });

  return cases;
}

function componentLayerCases(): Case[] {
  const cases: Case[] = [];
  const editComp = (componentId: string, drop: string) => (document: Document): Act => {
    const component = document.components.find((item) => item.id.value === componentId)!;
    const nodes = component.nodes.filter((node) => node.id.value !== drop).map((node) => ({ ...node, children: node.children.filter((child) => child.value !== drop) }));
    return { ok: true, operations: [{ kind: "UpdateComponent", id: id(componentId), patch: { nodes }, confirm: true } as Operation] };
  };
  const editCompBase = (store: DocumentStore, prefix: string, over: Partial<Component> = {}) => put(store, { kind: "CreateComponent", component: componentOf(`dcmp-${prefix}`, "Card", `d${prefix}`, [
    entry(`d${prefix}`, null, [0, 0, 160, 100], { kind: "frame", paint: { kind: "none" } }),
    entry(`d${prefix}-keep`, `d${prefix}`, [4, 4, 60, 30]),
    entry(`d${prefix}-gone`, `d${prefix}`, [80, 4, 60, 30]),
  ], over) });

  cases.push({
    thing: "layer in component", field: "property targets", look: "window",
    build() {
      const store = start();
      editCompBase(store, "el1", { properties: [{ id: "p-el1", name: "Show", type: "boolean", default: true, targets: ["del1-gone.visible"] }] });
      instance(store, "del1-inst", "dcmp-el1");
      return store.getDocument() as Document;
    },
    gone: () => "del1-gone", act: editComp("dcmp-el1", "del1-gone"),
  });

  cases.push({
    thing: "layer in component", field: "variant properties key", look: "window",
    build() {
      const store = start();
      editCompBase(store, "el2", {
        variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
        variants: [{ combination: { tone: "a" }, properties: {} }, { combination: { tone: "b" }, properties: { "del2-gone.visible": false } }],
      });
      instance(store, "del2-inst", "dcmp-el2");
      return store.getDocument() as Document;
    },
    gone: () => "del2-gone", act: editComp("dcmp-el2", "del2-gone"),
  });

  cases.push({
    thing: "layer in component", field: "overrides_whitelist", look: "window",
    build() {
      const store = start();
      editCompBase(store, "el3", { overrides_whitelist: ["del3-gone.visible"] });
      instance(store, "del3-inst", "dcmp-el3");
      return store.getDocument() as Document;
    },
    gone: () => "del3-gone", act: editComp("dcmp-el3", "del3-gone"),
  });

  cases.push({
    thing: "layer in component", field: "locked_overrides", look: "window",
    build() {
      const store = start();
      editCompBase(store, "el4", { locked_overrides: ["del4-gone.visible"] });
      instance(store, "del4-inst", "dcmp-el4");
      return store.getDocument() as Document;
    },
    gone: () => "del4-gone", act: editComp("dcmp-el4", "del4-gone"), refuses: true,
  });

  cases.push({
    thing: "layer in component", field: "slot node_id", look: "window",
    build() {
      const store = start();
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-el5", "Card", "del5", [
        entry("del5", null, [0, 0, 160, 100], { kind: "frame", paint: { kind: "none" } }),
        entry("del5-keep", "del5", [4, 4, 60, 30]),
        entry("del5-gone", "del5", [80, 4, 60, 30], { kind: "frame" }),
      ], {
        slots: [{ id: "sl-el5", name: "Content", node_id: id("del5-gone"), allowed_kinds: ["rect"], min: 0, max: 2 }],
      }) });
      instance(store, "del5-inst", "dcmp-el5");
      return store.getDocument() as Document;
    },
    gone: () => "del5-gone", act: editComp("dcmp-el5", "del5-gone"),
  });

  cases.push({
    thing: "layer in component", field: "instance override key", look: "window",
    build() {
      const store = start();
      editCompBase(store, "el6", { overrides_whitelist: ["del6-gone.visible"] });
      instance(store, "del6-inst", "dcmp-el6");
      put(store, { kind: "SetOverride", instance_id: id("del6-inst"), key: "del6-gone.visible", value: false } as Operation);
      return store.getDocument() as Document;
    },
    gone: () => "del6-gone", act: editComp("dcmp-el6", "del6-gone"),
  });

  cases.push({
    thing: "layer in component", field: "quality review node_id", look: "window",
    build() {
      const store = start();
      frame(store, "del7-keeper", [400, 0, 60, 40]);
      put(store, { kind: "CreateComponent", component: componentOf("dcmp-el7", "Card", "del7", [
        entry("del7", null, [0, 0, 160, 100], { kind: "frame", paint: { kind: "none" } }),
        entry("del7-keep", "del7", [4, 4, 60, 30]),
        entry("del7-gone", "del7", [80, 4, 60, 30], { kind: "frame" }),
      ]) });
      instance(store, "del7-inst", "dcmp-el7");
      return store.getDocument() as Document;
    },
    gone: () => "del7-gone", act: (document: Document): Act => {
      const component = document.components.find((item) => item.id.value === "dcmp-el7")!;
      const nodes = component.nodes.filter((node) => node.id.value !== "del7-gone").map((node) => ({ ...node, children: node.children.filter((child) => child.value !== "del7-gone") }));
      return { ok: true, operations: [{ kind: "UpdateComponent", id: id("dcmp-el7"), patch: { nodes }, confirm: true } as Operation] };
    },
  });

  return cases;
}

function extraLayerCases(): Case[] {
  const cases: Case[] = [];

  cases.push({
    thing: "layer", field: "page ordered_root_ids", look: "window",
    build() {
      const store = start();
      frame(store, "dlk-root", [400, 0, 80, 60]);
      frame(store, "dl-root", [0, 0, 100, 80]);
      return store.getDocument() as Document;
    },
    gone: () => "dl-root", act: deleteNode("dl-root"),
  });

  cases.push({
    thing: "layer", field: "parent children", look: "window",
    build() {
      const store = start();
      frame(store, "dl-par", [0, 0, 200, 120]);
      put(store, { kind: "CreateNode", node: F.leaf("dl-child", "rect", "dl-par", [10, 10, 40, 30], { paint: solid() }), page_id: id("pg") });
      frame(store, "dl-par-keep", [400, 0, 80, 60]);
      return store.getDocument() as Document;
    },
    gone: () => "dl-child", act: deleteNode("dl-child"),
  });

  cases.push({
    thing: "layer", field: "boolean argument_ids", refuses: true,
    build() {
      const store = start();
      const nodes = linked([
        entry("dl-bo-g", null, [0, 0, 160, 120], { kind: "group", paint: { kind: "none" } }),
        entry("dl-bo-g", null, [0, 0, 160, 120], { kind: "group", paint: { kind: "none" }, surface: { boolean: { op: "union", argument_ids: ["dl-bo-a", "dl-bo-b"] } } }),
        entry("dl-bo-a", "dl-bo-g", [10, 10, 40, 40]),
        entry("dl-bo-b", "dl-bo-g", [30, 10, 40, 40]),
      ]);
      put(store, { kind: "CreateNode", node: nodes[0]!, page_id: id("pg") });
      put(store, { kind: "CreateNode", node: F.leaf("dl-bo-a", "rect", "dl-bo-g", [10, 10, 40, 40], { paint: solid() }), page_id: id("pg") });
      put(store, { kind: "CreateNode", node: F.leaf("dl-bo-b", "rect", "dl-bo-g", [30, 10, 40, 40], { paint: solid() }), page_id: id("pg") });
      put(store, { kind: "UpdateNode", id: id("dl-bo-g"), patch: { surface: { boolean: { op: "union", argument_ids: ["dl-bo-a", "dl-bo-b"] } } } as never });
      return store.getDocument() as Document;
    },
    gone: () => "dl-bo-a", act: deleteNode("dl-bo-a"),
  });

  return cases;
}

describe.skipIf(!F.hasWasm)("delete truth, part 1b: components, variants, properties, slots and layers", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  describe("components", () => runCases(() => renderer, componentCases()));
  describe("variants", () => runCases(() => renderer, variantCases()));
  describe("sets", () => runCases(() => renderer, setCases()));
  describe("properties", () => runCases(() => renderer, propertyCases()));
  describe("slots", () => runCases(() => renderer, slotCases()));
  describe("layers in components", () => runCases(() => renderer, componentLayerCases()));
  describe("more layers", () => runCases(() => renderer, extraLayerCases()));
});


describe("what the window says before a variable is deleted", () => {
  const card = (store: DocumentStore, token: Token, property: string): void => {
    put(store, { kind: "CreateToken", token });
    chipInCard(store, [`dv-rect.token_bindings.${property}`]);
    instance(store, "dv-inst", "dv-chip");
    put(store, set("dv-inst", `dv-rect.token_bindings.${property}`, { token_id: token.id.value }));
  };

  it("names what a component will let its copies change", () => {
    const store = start();
    card(store, color("dv-red", "swap", "#ff0000"), "fill");
    expect(tokenDeletionNotes(store.getDocument() as Document, ["dv-red"])).toEqual({ changed: [], allowed: ["Chip › dv-rect"] });
  });

  it("names the layers that nothing keeps as they are", () => {
    const store = start();
    card(store, numberToken("dv-least", "least", "spacing", 90), "min_width");
    expect(tokenDeletionNotes(store.getDocument() as Document, ["dv-least"])).toEqual({ changed: ["Chip Instance › dv-rect"], allowed: [] });
    const made = deleteTokenCommand({ document: store.getDocument() as Document, id: "dv-least", detach: true });
    expect(made.ok && store.applyBatch(made.batch).ok).toBe(true);
    expect(JSON.stringify((store.getDocument() as Document).manifest.pages)).not.toContain("dv-least");
  });

  it("says nothing where a copy may hold the value already", () => {
    const store = start();
    put(store, { kind: "CreateToken", token: color("dv-red", "swap", "#ff0000") });
    chipInCard(store, ["dv-rect.token_bindings.fill", "dv-rect.paint"]);
    instance(store, "dv-inst", "dv-chip");
    put(store, set("dv-inst", "dv-rect.token_bindings.fill", { token_id: "dv-red" }));
    expect(tokenDeletionNotes(store.getDocument() as Document, ["dv-red"])).toEqual({ changed: [], allowed: [] });
  });

  it("names a value the component has locked since", () => {
    const store = start();
    put(store, { kind: "CreateToken", token: color("dv-red", "swap", "#ff0000") });
    chipInCard(store, ["dv-rect.token_bindings.fill", "dv-rect.paint"]);
    instance(store, "dv-inst", "dv-chip");
    put(store, set("dv-inst", "dv-rect.token_bindings.fill", { token_id: "dv-red" }));
    put(store, { kind: "UpdateComponent", id: id("dv-chip"), patch: { locked_overrides: ["dv-rect.paint"] } });
    expect(tokenDeletionNotes(store.getDocument() as Document, ["dv-red"]).changed).toEqual(["Chip Instance › dv-rect"]);
  });
});

describe("what the window says before a saved style is deleted", () => {
  it("names the copies that will not keep corners that differ", () => {
    const style = (idText: string, radii: number[]) => ({ id: id(idText), name: idText, kind: "appearance", corners: { radii, smooth: 0, proportion_lock: false } }) as unknown as SavedStyle;
    const store = start();
    const apart = style("dv-apart", [12, 0, 12, 0]);
    const alike = style("dv-alike", [12, 12, 12, 12]);
    chipInCard(store, ["dv-rect.style"]);
    instance(store, "dv-inst", "dv-chip");
    put(store, { kind: "CreateStyle", style: apart }, { kind: "CreateStyle", style: alike }, set("dv-inst", "dv-rect.style", "dv-apart"));
    const document = store.getDocument() as Document;
    expect(cornersLost(document, [apart]).map((node) => node.id.value)).toEqual(["dv-inst"]);
    expect(cornersLost(document, [alike])).toEqual([]);
  });

  it("the window before a style is deleted names a copy whose layer has smoothed corners of its own", () => {
    const store = start();
    const alike = { id: id("dv-alike"), name: "Alike", kind: "appearance", corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: false } } as SavedStyle;
    chipInCard(store, ["dv-rect.style"], { surface: { corners: { radii: [12, 12, 12, 12], smooth: 0.6, proportion_lock: false } } });
    instance(store, "dv-inst", "dv-chip");
    put(store, { kind: "CreateStyle", style: alike }, set("dv-inst", "dv-rect.style", "dv-alike"));
    expect(cornersLost(store.getDocument() as Document, [alike]).map((node) => node.id.value)).toEqual(["dv-inst"]);
  });
});

describe.skipIf(!F.hasWasm)("delete truth, part 1 faults: what a person sees", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  // A person deletes a variable that an instance overrides and the layer falls back to the component's own colour instead of keeping its look.
  it("variable: instance override token_bindings.fill", () => expect(checkCase(renderer, caseOf(tokenCases(), "variable", "instance override token_bindings.fill"))).toEqual([]));

  // A person confirms deleting a variable used in an instance's own fill and the product still refuses with the variable in use.
  it("variable: instance override surface fill color_token", () => expect(checkCase(renderer, caseOf(tokenCases(), "variable", "instance override surface fill color_token"))).toEqual([]));

  // A person deletes a style that an instance overrides and the layer shows the component's own style instead of keeping the deleted style's look.
  it("saved style: instance override style value", () => expect(checkCase(renderer, caseOf(styleCases(), "saved style", "instance override style value"))).toEqual([]));

  it("a variable only a variant holds is counted, and without detaching the refusal names the component", () => {
    const document = caseOf(variantItemCases(), "variable", "component variant fills").build();
    expect(tokenUseCount(document, id("dv-red"))).toBe(1);
    expect(deleteTokenCommand({ document, id: "dv-red" })).toMatchObject({ ok: false, message: expect.stringContaining("1: Chip") });
  });

  // A person deletes a layer and the connections that start at it, open it or switch it go with it, as does a start.
  it("layer: prototype link source_node_id", () => expect(checkCase(renderer, caseOf(layerCases(), "layer", "prototype link source_node_id"))).toEqual([]));
  it("layer: prototype start_frame_id", () => expect(checkCase(renderer, caseOf(layerCases(), "layer", "prototype start_frame_id"))).toEqual([]));
  it("layer: prototype link variant_change instance_node_id", () => expect(checkCase(renderer, caseOf(layerCases(), "layer", "prototype link variant_change instance_node_id"))).toEqual([]));

  // The mark of a deleted layer stays in the file for undo; a person sees it in no check and no count.
  it("the review mark of a deleted layer changes no check, no count and no exported page", () => {
    const testCase = caseOf(layerCases(), "layer", "quality review node_id");
    const store = F.storeOf(testCase.build());
    expect(applyAct(store, testCase.act(store.getDocument() as Document)).ok).toBe(true);
    const marked = store.getDocument() as Document;
    const { quality_reviews: marks, ...unmarked } = marked;
    expect(marks).toHaveLength(1);
    const seen = (document: Document) => ({
      audit: createIncrementalAuditState(document).entries.map((entry) => entry.issue),
      site: splitDismissed(document, checkSite(document)),
      page: exportHtml(document, { format: "html" }).files,
    });
    expect(seen(marked)).toEqual(seen(unmarked as Document));
  });
});

function diffPaths(a: unknown, b: unknown, path = ""): string[] {
  if (a === b) return [];
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return [path];
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return [path];
    return a.flatMap((item, index) => diffPaths(item, b[index], `${path}[${index}]`));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const out: string[] = [];
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const at = path ? `${path}.${key}` : key;
    if (!(key in left) || !(key in right)) out.push(at);
    else out.push(...diffPaths(left[key], right[key], at));
  }
  return out;
}

function withoutRevision(document: Document): unknown {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return wire;
}

interface RenameCase {
  thing: string;
  field: string;
  oldName: string;
  duplicateName: string;
  build(): Document;
  rename(newName: string): (document: Document) => Act;
  look?: "same" | "window";
  allowedChange?: RegExp[];
  skipOld?: boolean;
  fault?: boolean;
}

function checkRename(renderer: RustRenderer, testCase: RenameCase, newName: string, label: string, edge: boolean): string[] {
  const faults: string[] = [];
  const before = testCase.build();
  const valid = validateStrict(before);
  if (!valid.ok) return [`the document before is not valid: ${valid.error.message}`];
  const beforeLook = testCase.look === "same" ? F.look(renderer, before) : null;
  const store = F.storeOf(before);
  const startCanonical = canonical(before);
  const outcome = applyAct(store, testCase.rename(newName)(before));
  if (!outcome.ok) return []; // a clean refusal leaves the document as it was
  const after = store.getDocument() as Document;
  const strict = validateStrict(after);
  if (!strict.ok) faults.push(`validateStrict refuses the result: ${strict.error.message}`);
  const engine = engineRead(renderer, after);
  if (engine) faults.push(`the engine refuses the result: ${engine}`);
  const raw = toJson(after);
  if (!testCase.skipOld && raw.includes(testCase.oldName)) {
    const places = placesOf(JSON.parse(raw) as unknown, testCase.oldName);
    faults.push(`${label} still names "${testCase.oldName}" at ${places.slice(0, 5).join(", ")}`);
  }
  if (beforeLook && testCase.look === "same") {
    const different = F.differences(beforeLook, F.look(renderer, after));
    if (different.length > 0) faults.push(`the look changed: ${different.slice(0, 3).join(" ; ")}`);
  }
  if (!edge) {
    const changed = diffPaths(withoutRevision(before), withoutRevision(after)).filter(
      (path) => !(testCase.allowedChange ?? []).some((rule) => rule.test(path)),
    );
    if (changed.length > 0) faults.push(`changed more than the name: ${changed.slice(0, 6).join(", ")}`);
  }
  const undone = store.undo();
  if (!undone.ok) faults.push(`undo refused: ${undone.error.message}`);
  else if (canonical(store.getDocument() as Document) !== startCanonical) faults.push(`undo gave another document`);
  return faults;
}

const renameOp = (operations: Operation[]) => (_document: Document): Act => ({ ok: true, operations });

function renameCases(): RenameCase[] {
  const cases: RenameCase[] = [];

  cases.push({
    thing: "variable", field: "name", oldName: "Brand Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^tokens\[\d+\]\.name$/],
    build() {
      const store = start();
      put(store,
        { kind: "CreateToken", token: color("dr-token", "Brand Old") },
        { kind: "CreateToken", token: color("dr-token-twin", "Same Name", "#ff0000") },
        { kind: "CreateToken", token: color("dr-token-alias", "Alias", "#336699", { alias: id("dr-token") }) });
      box(store, { token_bindings: { fill: id("dr-token") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const made = updateTokenCommand({ document, id: "dr-token", patch: { name } });
      return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
    },
  });

  cases.push({
    thing: "collection", field: "name", oldName: "Theme Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^token_collections\[\d+\]\.name$/],
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dr-col"), name: "Theme Old", default_mode: "day", modes: [{ id: "day", name: "Day" }] } },
        { kind: "CreateTokenCollection", collection: { id: id("dr-col-twin"), name: "Same Name", default_mode: "day", modes: [{ id: "day", name: "Day" }] } },
        { kind: "CreateToken", token: color("dr-col-token", "Brand", "#336699", { collection: id("dr-col") }) });
      box(store, { token_bindings: { fill: id("dr-col-token") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    rename: (name) => renameOp([{ kind: "UpdateTokenCollection", id: id("dr-col"), patch: { name } }]),
  });

  cases.push({
    thing: "mode", field: "name", oldName: "Day Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^token_collections\[\d+\]\.modes\[\d+\]\.name$/],
    build() {
      const store = start();
      put(store,
        { kind: "CreateTokenCollection", collection: { id: id("dr-mcol"), name: "Theme", default_mode: "other", modes: [{ id: "day", name: "Day Old" }, { id: "other", name: "Same Name" }] } },
        { kind: "CreateToken", token: color("dr-m-token", "Brand", "#336699", { collection: id("dr-mcol"), mode_values: { day: { value: "#ff0000" } } }) });
      box(store, { token_bindings: { fill: id("dr-m-token") }, paint: { kind: "none" } });
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const collection = (document.token_collections ?? []).find((item) => item.id.value === "dr-mcol")!;
      const modes = (collection.modes ?? []).map((item) => (item.id === "day" ? { ...item, name } : item));
      return { ok: true, operations: [{ kind: "UpdateTokenCollection", id: id("dr-mcol"), patch: { modes } }] };
    },
  });

  cases.push({
    thing: "saved style", field: "name", oldName: "Card Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^styles\[\d+\]\.name$/],
    build() {
      const store = start();
      box(store);
      const style = (idText: string, name: string): SavedStyle => ({
        id: id(idText), name, kind: "appearance",
        fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba } }],
      });
      put(store,
        { kind: "CreateStyle", style: style("dr-style", "Card Old") },
        { kind: "CreateStyle", style: style("dr-style-twin", "Same Name") },
        { kind: "UpdateNode", id: id("box"), patch: { style: "dr-style" } as never });
      return store.getDocument() as Document;
    },
    rename: (name) => renameOp([{ kind: "UpdateStyle", id: id("dr-style"), patch: { name } }]),
  });

  cases.push({
    thing: "component", field: "name", oldName: "Chip Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^components\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "dr-keeper", [400, 0, 60, 40]);
      put(store,
        { kind: "CreateComponent", component: simpleComp("dr-comp", "Chip Old", "drc") },
        { kind: "CreateComponent", component: simpleComp("dr-comp-twin", "Same Name", "drt") });
      instance(store, "dr-inst", "dr-comp", [0, 0], { name: "My Instance" } as never);
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const made = updateComponentCommand({ document, id: "dr-comp", patch: { name } });
      return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
    },
  });

  cases.push({
    thing: "variant", field: "name", oldName: "Chip Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^components\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "drv-keeper", [400, 0, 60, 40]);
      put(store,
        { kind: "CreateComponent", component: simpleComp("dr-var", "Chip Old", "drv") },
        { kind: "CreateComponent", component: simpleComp("dr-var-other", "Chip Other", "drvo") },
        { kind: "CreateComponent", component: simpleComp("dr-var-twin", "Same Name", "drvt") });
      put(store, { kind: "CreateComponentSet", set: { id: id("dr-set-var"), name: "Chips", axes: [{ name: "flavor", values: ["Vanilla", "Chocolate"] }], members: [{ component_id: id("dr-var"), values: ["Vanilla"] }, { component_id: id("dr-var-other"), values: ["Chocolate"] }] } });
      instance(store, "drv-inst", "dr-var", [0, 0], { variant: { flavor: "Vanilla" }, name: "My Variant" } as never);
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const made = updateComponentCommand({ document, id: "dr-var", patch: { name } });
      return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
    },
  });

  cases.push({
    thing: "set", field: "name", oldName: "Chips Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^component_sets\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "drs-keeper", [400, 0, 60, 40]);
      put(store,
        { kind: "CreateComponent", component: simpleComp("dr-set-a", "A", "drsa") },
        { kind: "CreateComponent", component: simpleComp("dr-set-b", "B", "drsb") },
        { kind: "CreateComponent", component: simpleComp("dr-set-c", "C", "drsc") },
        { kind: "CreateComponent", component: simpleComp("dr-set-d", "D", "drsd") },
        { kind: "CreateComponentSet", set: { id: id("dr-set"), name: "Chips Old", axes: [{ name: "flavor", values: ["Vanilla", "Chocolate"] }], members: [{ component_id: id("dr-set-a"), values: ["Vanilla"] }, { component_id: id("dr-set-b"), values: ["Chocolate"] }] } },
        { kind: "CreateComponentSet", set: { id: id("dr-set-twin"), name: "Same Name", axes: [{ name: "flavor", values: ["Vanilla", "Chocolate"] }], members: [{ component_id: id("dr-set-c"), values: ["Vanilla"] }, { component_id: id("dr-set-d"), values: ["Chocolate"] }] } });
      instance(store, "drs-inst", "dr-set-a", [0, 0], { variant: { flavor: "Vanilla" } });
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const set = (document.component_sets ?? []).find((item) => item.id.value === "dr-set")!;
      return { ok: true, operations: [renameSet(set, name)] };
    },
  });

  cases.push({
    thing: "variant axis", field: "axis name", oldName: "flavor", duplicateName: "Same Name", look: "same",
    allowedChange: [/^component_sets\[\d+\]\.axes\[\d+\]\.name$/, /^manifest\.pages\[0\]\.nodes\[\d+\]\.variant(\..*)?$/],
    build() {
      const store = start();
      frame(store, "dra-keeper", [400, 0, 60, 40]);
      put(store,
        { kind: "CreateComponent", component: simpleComp("dr-axis-a", "A", "draa") },
        { kind: "CreateComponent", component: simpleComp("dr-axis-b", "B", "drab") });
      put(store, { kind: "CreateComponentSet", set: { id: id("dr-set-axis"), name: "Chips", axes: [{ name: "flavor", values: ["Vanilla", "Chocolate"] }], members: [{ component_id: id("dr-axis-a"), values: ["Vanilla"] }, { component_id: id("dr-axis-b"), values: ["Chocolate"] }] } });
      instance(store, "dra-inst", "dr-axis-b");
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const set = (document.component_sets ?? []).find((item) => item.id.value === "dr-set-axis")!;
      return { ok: true, operations: [renameAxis(set, 0, name)] };
    },
  });

  cases.push({
    thing: "variant axis", field: "axis value", oldName: "Vanilla", duplicateName: "Same Name", look: "same",
    allowedChange: [/^component_sets\[\d+\]\.axes\[\d+\]\.values\[\d+\]$/, /^component_sets\[\d+\]\.members\[\d+\]\.values\[\d+\]$/, /^manifest\.pages\[0\]\.nodes\[\d+\]\.variant(\..*)?$/],
    build() {
      const store = start();
      frame(store, "drval-keeper", [400, 0, 60, 40]);
      put(store,
        { kind: "CreateComponent", component: simpleComp("dr-val-a", "A", "drva") },
        { kind: "CreateComponent", component: simpleComp("dr-val-b", "B", "drvb") });
      put(store, { kind: "CreateComponentSet", set: { id: id("dr-set-val"), name: "Chips", axes: [{ name: "flavor", values: ["Vanilla", "Chocolate"] }], members: [{ component_id: id("dr-val-a"), values: ["Vanilla"] }, { component_id: id("dr-val-b"), values: ["Chocolate"] }] } });
      instance(store, "drval-inst", "dr-val-b");
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const set = (document.component_sets ?? []).find((item) => item.id.value === "dr-set-val")!;
      return { ok: true, operations: [renameValue(set, 0, "Vanilla", name)] };
    },
  });

  cases.push({
    thing: "property", field: "name", oldName: "Show Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^components\[\d+\]\.properties\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "drp-keeper", [400, 0, 60, 40]);
      put(store, { kind: "CreateComponent", component: componentOf("dr-prop", "Card", "drpr", [
        entry("drpr", null, [0, 0, 120, 60], { kind: "frame", paint: { kind: "none" } }),
        entry("drpr-rect", "drpr", [4, 4, 100, 40]),
      ], { properties: [{ id: "pkey-r", name: "Show Old", type: "boolean", default: true, targets: ["drpr-rect.visible"] }] }) });
      instance(store, "drp-inst", "dr-prop");
      put(store, { kind: "SetOverride", instance_id: id("drp-inst"), key: "pkey-r", value: false } as Operation);
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const component = document.components.find((item) => item.id.value === "dr-prop")!;
      return { ok: true, operations: renameProperty(document, component, "pkey-r", name) };
    },
  });

  cases.push({
    thing: "slot", field: "name", oldName: "Content Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^components\[\d+\]\.slots\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "drsl-keeper", [400, 0, 60, 40]);
      put(store, { kind: "CreateComponent", component: componentOf("dr-slot", "Card", "drsl", [
        entry("drsl", null, [0, 0, 160, 100], { kind: "frame", paint: { kind: "none" } }),
        entry("drsl-body", "drsl", [8, 8, 140, 60], { kind: "frame", paint: { kind: "none" } }),
      ], { slots: [{ id: "sl-dr", name: "Content Old", node_id: id("drsl-body"), allowed_kinds: ["rect"], min: 0, max: 2 }] }) });
      instance(store, "drsl-inst", "dr-slot");
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const component = document.components.find((item) => item.id.value === "dr-slot")!;
      const slots = (component.slots ?? []).map((slot) => ({ ...slot, name }));
      return { ok: true, operations: [slotsOperation(component, slots)] };
    },
  });

  cases.push({
    thing: "width range", field: "name", oldName: "Narrow Old", duplicateName: "Same Name", look: "window",
    skipOld: true,
    allowedChange: [/^manifest\.breakpoints\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "drr-keeper", [400, 0, 60, 40]);
      put(store,
        { kind: "DefineBreakpoint", breakpoint: { id: id("dr-range"), name: "Narrow Old", min_width: 0, max_width: 600 } },
        { kind: "DefineBreakpoint", breakpoint: { id: id("dr-range-twin"), name: "Same Name", min_width: 601, max_width: 900 } });
      box(store);
      return store.getDocument() as Document;
    },
    rename: (name) => renameOp([{ kind: "UpdateBreakpoint", breakpoint: { id: id("dr-range"), name, min_width: 0, max_width: 600 } }]),
  });

  cases.push({
    thing: "page", field: "name", oldName: "Page Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^manifest\.pages\[\d+\]\.name$/],
    build() {
      const store = start();
      put(store, { kind: "CreatePage", id: id("dr-page-twin"), name: "Same Name" });
      box(store);
      put(store, { kind: "RenamePage", id: id("pg"), name: "Page Old" });
      return store.getDocument() as Document;
    },
    rename: (name) => (document) => {
      const made = renamePageCommand({ document, pageId: "pg", name });
      return made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message };
    },
  });

  cases.push({
    thing: "layer", field: "name", oldName: "Box Old", duplicateName: "Same Name", look: "same",
    allowedChange: [/^manifest\.pages\[0\]\.nodes\[\d+\]\.name$/],
    build() {
      const store = start();
      frame(store, "drl-keeper", [400, 0, 60, 40], { name: "Same Name" });
      box(store, { name: "Box Old" });
      return store.getDocument() as Document;
    },
    rename: (name) => renameOp([{ kind: "UpdateNode", id: id("box"), patch: { name } }]),
  });

  return cases;
}


describe.skipIf(!F.hasWasm)("delete truth, part 2: renaming", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  for (const testCase of renameCases()) {
    if (!testCase.fault) {
      it(`${testCase.thing}: rename ${testCase.field}`, () => {
        expect(checkRename(renderer, testCase, "Renamed Thing", "rename", false)).toEqual([]);
      });
      it(`${testCase.thing}: rename ${testCase.field} to the name of a twin`, () => {
        expect(checkRename(renderer, testCase, testCase.duplicateName, "same-name rename", true)).toEqual([]);
      });
    }
    it(`${testCase.thing}: rename ${testCase.field} to an empty name`, () => {
      expect(checkRename(renderer, testCase, "", "empty-name rename", true)).toEqual([]);
    });
    it(`${testCase.thing}: rename ${testCase.field} to a 200-letter name`, () => {
      expect(checkRename(renderer, testCase, "N".repeat(200), "long-name rename", true)).toEqual([]);
    });
  }

  // Only an agent can leave a word of a set on an instance: the inspector chooses another component instead. Nothing
  // reads it, so a renaming leaves it where it is.
  it.each([["axis name", "dra-inst"], ["axis value", "drval-inst"]])("a word of a set written on an instance by hand is read by nothing: %s", (field, instanceId) => {
    const testCase = caseOf(renameCases(), "variant axis", field) as RenameCase;
    const made = testCase.build();
    const held = F.storeOf(made);
    put(held, { kind: "UpdateNode", id: id(instanceId), patch: { variant: { flavor: "Vanilla" } } as never });
    const before = held.getDocument() as Document;
    const seen = (document: Document) => {
      const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === instanceId)!;
      const resolved = resolveInstance(document, node);
      return { held: node.variant, component: resolved.component_id, variant: resolved.variant, problems: resolved.diagnostics, state: instanceSetState(document, node)!.component.id };
    };
    const [look, was, page] = [F.look(renderer, before), seen(before), exportHtml(before, { format: "html" }).files];
    expect(was).toMatchObject({ held: { flavor: "Vanilla" }, variant: {}, problems: [] });
    expect(applyAct(held, testCase.rename("Renamed Thing")(before)).ok).toBe(true);
    const after = held.getDocument() as Document;
    expect(seen(after)).toEqual(was);
    expect(F.differences(look, F.look(renderer, after))).toEqual([]);
    expect(exportHtml(after, { format: "html" }).files).toEqual(page);
  });

  it("choosing in a set writes no word on the instance", () => {
    const store = F.storeOf(caseOf(renameCases(), "variant axis", "axis value").build());
    put(store, { kind: "SetInstanceVariant", instance_id: id("drval-inst"), variant: { flavor: "Vanilla" } });
    const node = (store.getDocument() as Document).manifest.pages[0]!.nodes.find((item) => item.id.value === "drval-inst")!;
    expect(node.component_ref?.value).toBe("dr-val-a");
    expect(node.variant).toBeUndefined();
  });
});

function exactPlaces(value: unknown, needle: string, path = ""): string[] {
  if (typeof value === "string") return value === needle ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((item, at) => exactPlaces(item, needle, `${path}[${at}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => {
      const at = path ? `${path}.${key}` : key;
      return [...(key === needle ? [at] : []), ...exactPlaces(item, needle, at)];
    });
  }
  return [];
}

/** Adds to a seeded design: variables that alias one another, a saved style, a second width range, and a set that follows the width. */
function augmentDesign(store: DocumentStore, seed: number): void {
  const rnd = F.seeded(seed * 7919 + 13);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  const tryPut = (...operations: Operation[]): boolean => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
    return result.ok;
  };
  const document = () => store.getDocument() as Document;
  const hue = pick(["#336699", "#aa44cc", "#228844", "#cc6622"]);
  let baseColor = document().tokens.find((token) => token.kind.kind === "color");
  if (!baseColor) {
    baseColor = color(`p${seed}-base`, `Base ${seed}`, hue);
    tryPut({ kind: "CreateToken", token: baseColor });
  }
  const alias = color(`p${seed}-alias`, `Alias ${seed}`, hue, { alias: id(baseColor.id.value), ...(document().tokens.find((item) => item.id.value === baseColor!.id.value)?.collection ? { collection: document().tokens.find((item) => item.id.value === baseColor!.id.value)!.collection } : {}) });
  tryPut({ kind: "CreateToken", token: alias });
  const alias2 = color(`p${seed}-alias2`, `Alias Two ${seed}`, hue, { alias: id(alias.id.value), ...(alias.collection ? { collection: alias.collection } : {}) });
  tryPut({ kind: "CreateToken", token: alias2 });

  const pageNodes = () => document().manifest.pages.flatMap((page) => page.nodes);
  const rect = pageNodes().find((node) => node.kind === "rect" && !node.parent_id) ?? pageNodes().find((node) => node.kind === "rect");
  if (rect) {
    const bound = tryPut({ kind: "BindToken", node_id: rect.id, property: "fill", token_id: alias2.id });
    if (!bound) tryPut({ kind: "BindToken", node_id: rect.id, property: "fill", token_id: alias.id });
  }
  if (!(document().styles ?? []).length) {
    const styled = rect ?? pageNodes().find((node) => node.kind === "frame");
    if (styled) {
      const rgb = { r: 10 + Math.floor(rnd() * 200), g: 10 + Math.floor(rnd() * 200), b: 10 + Math.floor(rnd() * 200), a: 255 };
      const style: SavedStyle = { id: id(`p${seed}-style`), name: `Saved ${seed}`, kind: "appearance", fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb } }] };
      if (tryPut({ kind: "CreateStyle", style })) tryPut({ kind: "UpdateNode", id: styled.id, patch: { style: style.id.value } as never });
    }
  }

  tryPut({ kind: "DefineBreakpoint", breakpoint: { id: id(`p${seed}-wide`), name: "Wide", min_width: 601, max_width: 2000 } });
  const rangeNames = (document().manifest.breakpoints ?? []).map((range) => range.name);
  const axisValues = rangeNames.includes("Narrow") && rangeNames.includes("Wide") ? ["Narrow", "Wide"] : rangeNames.slice(0, 2);
  const compA = simpleComp(`p${seed}-a`, `A ${seed}`, `pa${seed}`, {
    nodes: [
      entry(`pa${seed}`, null, [0, 0, 100, 40], { kind: "frame", paint: { kind: "none" } }),
      entry(`pa${seed}-rect`, `pa${seed}`, [4, 4, 80, 24], { paint: solid(30, 120, 180) }),
    ],
  });
  const compB = componentOf(`p${seed}-b`, `B ${seed}`, `pb${seed}`, linked([
    entry(`pb${seed}`, null, [0, 0, 120, 60], { kind: "frame", paint: { kind: "none" } }),
    F.leaf(`pb${seed}-inst`, "instance", `pb${seed}`, [10, 10, 100, 40], { component_ref: id(`p${seed}-a`), paint: { kind: "none" } }),
  ]));
  const madeA = tryPut({ kind: "CreateComponent", component: compA });
  const madeB = tryPut({ kind: "CreateComponent", component: compB });
  if (madeA && madeB && axisValues.length === 2) {
    const members = [{ component_id: id(`p${seed}-a`), values: [axisValues[0]!] }, { component_id: id(`p${seed}-b`), values: [axisValues[1]!] }];
    const madeSet = tryPut({ kind: "CreateComponentSet", set: { id: id(`p${seed}-set`), name: `Width set ${seed}`, axes: [{ name: "byWidth", values: axisValues }], width_axis: "byWidth", members } });
    if (madeSet) {
      const at: [number, number] = [Math.floor(rnd() * 400), 620 + Math.floor(rnd() * 120)];
      tryPut({ kind: "CreateInstance", id: id(`p${seed}-inst`), component_id: id(`p${seed}-b`), page_id: id("pg"), geometry: { x: at[0], y: at[1], width: 120, height: 60, rotation: 0 } });
    }
  }
}

function randomDeletion(document: Document, rnd: () => number): { label: string; gone: string; act: Act } | null {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  const choices: Array<() => { label: string; gone: string; act: Act } | null> = [
    () => {
      const token = document.tokens.length > 0 ? pick(document.tokens) : null;
      if (!token) return null;
      const gone = token.id.value;
      const made = deleteTokenCommand({ document, id: gone, detach: true });
      return { label: `token ${gone}`, gone, act: made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message } };
    },
    () => {
      const style = (document.styles ?? []).length > 0 ? pick(document.styles ?? []) : null;
      if (!style) return null;
      return { label: `style ${style.id.value}`, gone: style.id.value, act: { ok: true, operations: [{ kind: "DeleteStyle", id: style.id, detach: true }] } };
    },
    () => {
      const nodes = document.manifest.pages.flatMap((page) => page.nodes);
      const node = nodes.length > 0 ? pick(nodes) : null;
      if (!node) return null;
      const made = deleteNodeCommand({ document, pageId: "pg", id: node.id.value });
      return { label: `layer ${node.id.value}`, gone: node.id.value, act: made.ok ? { ok: true, operations: made.batch.operations } : { ok: false, message: made.message } };
    },
    () => {
      const range = (document.manifest.breakpoints ?? []).length > 0 ? pick(document.manifest.breakpoints ?? []) : null;
      if (!range) return null;
      return { label: `range ${range.id.value}`, gone: range.id.value, act: { ok: true, operations: [{ kind: "DeleteBreakpoint", id: range.id }] } };
    },
  ];
  const order = [0, 1, 2, 3].sort(() => rnd() - 0.5);
  for (const index of order) {
    const made = choices[index]!();
    if (made) return made;
  }
  return null;
}

describe.skipIf(!F.hasWasm)("delete truth, part 3: seeded designs", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  it("150 seeds delete five random things in a row with both cores, no gone id, and one undo each", () => {
    const faults: string[] = [];
    let deletions = 0;
    for (let seed = 1; seed <= 150 && faults.length === 0; seed++) {
      const generated = F.randomDocument(seed);
      augmentDesign(generated.store, seed);
      const start = generated.store.getDocument() as Document;
      const valid = validateStrict(start);
      if (!valid.ok) {
        faults.push(`seed ${seed} design before delete: ${valid.error.message}`);
        break;
      }
      const rnd = F.seeded(seed * 104729 + 7);
      for (let step = 0; step < 5 && faults.length === 0; step++) {
        let chosen: { label: string; gone: string; act: Act } | null = null;
        let stepStart = "";
        let outcome: { ok: boolean; message?: string } = { ok: false };
        for (let tries = 0; tries < 40 && !outcome.ok; tries++) {
          const candidate = randomDeletion(generated.store.getDocument() as Document, rnd);
          if (!candidate) break;
          if (!candidate.act.ok) continue;
          const before = generated.store.getDocument() as Document;
          const result = generated.store.applyBatch({ expected_revision: before.manifest.revision, operations: candidate.act.operations });
          if (!result.ok) continue;
          chosen = candidate;
          stepStart = canonical(before);
          outcome = { ok: true };
        }
        if (!chosen || !outcome.ok) {
          faults.push(`seed ${seed} step ${step}: no deletion accepted`);
          break;
        }
        deletions += 1;
        const after = generated.store.getDocument() as Document;
        const strict = validateStrict(after);
        if (!strict.ok) faults.push(`seed ${seed} step ${step} ${chosen.label}: validateStrict ${strict.error.message}`);
        const engine = engineRead(renderer, after);
        if (engine) faults.push(`seed ${seed} step ${step} ${chosen.label}: engine ${engine}`);
        const wire = JSON.parse(toJson(after)) as unknown;
        const places = exactPlaces(wire, chosen.gone).filter((path) => !path.endsWith(".name"));
        if (places.length > 0) faults.push(`seed ${seed} step ${step} ${chosen.label}: still names it at ${places.slice(0, 4).join(", ")}`);
        const undone = generated.store.undo();
        if (!undone.ok) faults.push(`seed ${seed} step ${step} ${chosen.label}: undo refused ${undone.error.message}`);
        else if (canonical(generated.store.getDocument() as Document) !== stepStart) faults.push(`seed ${seed} step ${step} ${chosen.label}: undo gave another document`);
        const redone = generated.store.redo();
        if (!redone.ok) faults.push(`seed ${seed} step ${step} ${chosen.label}: redo refused ${redone.error.message}`);
        else if (canonical(generated.store.getDocument() as Document) !== canonical(after)) faults.push(`seed ${seed} step ${step} ${chosen.label}: redo gave another document`);
      }
    }
    expect(faults).toEqual([]);
    expect(deletions).toBe(750);
  }, 60_000);
});
