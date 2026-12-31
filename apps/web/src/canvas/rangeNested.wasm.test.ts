/**
 * @vitest-environment node
 *
 * A screen that holds more than plain layers: a copy of a component with a filling layer of its own and a slot with
 * content, and a pinned layer. A layout action on the screen keeps every box at every width, and writes nothing into
 * the component.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type DocumentStore, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { groupSelectionCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { setLayoutCommand } from "./nodeCommand.ts";
import { doc, projector, send } from "./rangeHarness.ts";
import { widthViewDocument } from "./widthViews.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const row = { kind: "row", gap: 8, padding, align: "start" } as const;

function design(width: number): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 }] } });
  const apply = (operations: Operation[]) => {
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!made.ok) throw new Error(made.error.message);
  };
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const root = F.leaf("m", "frame", null, [0, 0, 300, 140], { layout: { ...row, kind: "column" } });
  root.children = [parseId("m-line"), parseId("m-body")];
  const nodes = [root, F.leaf("m-line", "rect", "m", [10, 10, 50, 20], { size_mode: ["fill", "fixed"], paint: red }), F.leaf("m-body", "frame", "m", [10, 40, 280, 80], { size_mode: ["fill", "fixed"], layout: row })];
  apply([{ kind: "CreateComponent", component: { id: parseId("card"), name: "Card", root_node_id: parseId("m"), nodes, overrides_whitelist: ["visible"], slots: [{ id: "body", name: "Body", node_id: parseId("m-body"), allowed_kinds: ["rect"] }] } as unknown as Component }]);
  apply([add(F.leaf("screen", "frame", null, [0, 0, width, 400], { layout: row }))]);
  apply([{ kind: "CreateInstance", id: parseId("copy"), component_id: parseId("card"), parent_id: parseId("screen") }]);
  apply([
    { kind: "UpdateNode", id: parseId("copy"), patch: { size_mode: ["fill", "fixed"] } },
    { kind: "CreateNode", node: { ...F.leaf("held", "rect", "copy", [0, 0, 40, 30], { size_mode: ["fill", "fixed"], paint: red }), slot: "body" } as never },
    add(F.leaf("side", "rect", "screen", [600, 20, 80, 40], { paint: red })),
    add(F.leaf("pin", "rect", "screen", [30, 200, 70, 30], { paint: red, placement: { x: { kind: "end", offset: 40 }, y: { kind: "start", offset: 200 } } })),
    { kind: "SetWidthOverride", id: parseId("side"), range_ids: [parseId("narrow")], set: { size: { width: 120 } } },
    { kind: "SetWidthOverride", id: parseId("pin"), range_ids: [parseId("narrow")], set: { size: { height: 50 } } },
  ]);
  return store;
}

let renderer: RustRenderer;
beforeAll(async () => {
  if (F.hasWasm) renderer = await F.openRenderer();
});
afterAll(() => renderer?.dispose());

/** The size of every box the screen draws, those inside the copy among them. */
function sizes(document: Document, width: number) {
  const boxes = projector(renderer)(widthViewDocument(document, "pg", "screen", width)!);
  const size = (box: { width: number; height: number }) => [Math.round(box.width * 10) / 10, Math.round(box.height * 10) / 10];
  // The layers of the component are drawn inside the box of the copy, with no box of their own: the slot, which the
  // engine reports, stands for the frame that holds it.
  const slots = boxes.flatMap((box) => (box.slots ?? []).map((slot) => [`${box.id}/${slot.id}`, size(slot)] as const));
  return Object.fromEntries([...boxes.filter((box) => box.id !== "screen" && box.id !== "box").map((box) => [box.id, size(box)] as const), ...slots]);
}

type Action = "off" | "group" | "wrap" | "ungroup";

describe.skipIf(!F.hasWasm)("layout actions on a screen with copies and pinned layers", () => {
  const cases = (["off", "group", "wrap", "ungroup"] as const).flatMap((action) => [800, 500].map((width) => [action, width] as const));
  it.each(cases)("%s, worked at %s", (action: Action, width) => {
    const store = design(width);
    const widths = width === 800 ? [800, 390] : [768, 500];
    const group = (into: "group" | "frame") => send(renderer, store, (document, scene) => groupSelectionCommand({ document, pageId: "pg", selection: ["copy", "side"], sceneNodes: scene, into, makeId: () => "box" }));
    if (action === "ungroup") group("group");
    const before = widths.map((at) => sizes(doc(store), at));
    const components = JSON.stringify(doc(store).components);
    if (action === "off") send(renderer, store, (document, drawn) => setLayoutCommand({ document, pageId: "pg", id: "screen", layout: { kind: "none" }, drawn }));
    else if (action === "ungroup") send(renderer, store, (document, scene) => ungroupSelectionCommand({ document, pageId: "pg", selection: ["box"], sceneNodes: scene }));
    else group(action === "wrap" ? "frame" : "group");
    expect(JSON.stringify(doc(store).components)).toBe(components);
    expect(Object.keys(before[0]!)).toEqual(expect.arrayContaining(["copy", "copy/body", "held", "side", "pin"]));
    widths.forEach((at, index) => expect(sizes(doc(store), at), `at ${at}`).toEqual(before[index]));
  });
});
