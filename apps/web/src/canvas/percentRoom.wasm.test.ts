/**
 * @vitest-environment node
 *
 * A side made a percent by hand keeps its length in a slot, also where the slot frame is a grid and where the copy is
 * hidden at that moment.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, setLayoutItemBatch, type Component, type Document, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { percentRoom, percentThatKeeps } from "./percentByHand.ts";
import { shownGeometry } from "./shownGeometry.ts";

const none = { top: 0, right: 0, bottom: 0, left: 0 };
const GRID = { kind: "grid", columns: 2, gap: 10, row_gap: 10, padding: none, align: "start" };
const ROW = { kind: "row", gap: 10, padding: none, align: "start" };

/** A card copy with two layers in its slot; the second is the one that gets the percent. */
function build(layout: object, hidden: boolean) {
  const store = F.storeOf(F.emptyDocument());
  const send = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const root = F.leaf("s", "frame", null, [0, 0, 220, 140]);
  root.children = [parseId("s-body")];
  send([{ kind: "CreateComponent", component: { id: parseId("shell"), name: "Shell", root_node_id: parseId("s"), nodes: [root, F.leaf("s-body", "frame", "s", [10, 10, 190, 110], { layout })], overrides_whitelist: ["visible"], slots: [{ id: "body", name: "Body", node_id: parseId("s-body"), allowed_kinds: ["rect"] }] } as unknown as Component }]);
  send([{ kind: "CreateNode", node: F.leaf("board", "frame", null, [0, 0, 300, 200]) as never } as Operation]);
  send([{ kind: "CreateInstance", id: parseId("copy"), component_id: parseId("shell"), parent_id: parseId("board") }]);
  for (const id of ["first", "second"]) send([{ kind: "CreateNode", node: { ...F.leaf(id, "rect", "copy", [0, 0, 40, 30]), slot: "body" } as never }]);
  if (hidden) send([{ kind: "UpdateNode", id: parseId("copy"), patch: { visible: false } }]);
  return { store, send };
}

describe.skipIf(!F.hasWasm)("a percent made by hand in a slot", () => {
  let renderer: RustRenderer;
  beforeAll(async () => { renderer = await F.openRenderer(); });
  afterAll(() => renderer?.dispose());

  const boxes = (document: Document) => F.boxesOf(renderer, document);
  const second = (document: Document) => boxes(document).find((box) => box.id === "second")!;

  it.each([["a grid", GRID, false], ["a row, in a hidden copy", ROW, true], ["a grid, in a hidden copy", GRID, true]] as const)("keeps both sides in a slot that is %s", (_, layout, hidden) => {
    const { store, send } = build(layout, hidden);
    for (const [axis, side] of [[0, "width"], [1, "height"]] as const) {
      const document = store.getDocument() as Document;
      const page = F.pageOf(document);
      const node = page.nodes.find((item) => item.id.value === "second")!;
      const scene = boxes(document);
      const drawn = shownGeometry(page, node, scene);
      const room = percentRoom(document, page, node, page.nodes.find((item) => item.id.value === "copy")!, "parent", axis, scene);
      const percent = percentThatKeeps(drawn[side], room);
      const made = setLayoutItemBatch(document, parseId("second"), { size_rel: { ...node.size_rel, [side]: { percent, of: "parent" } } });
      const applied = F.send(store, made, scene);
      expect(applied.ok ? null : applied.error.message).toBeNull();
    }
    if (hidden) send([{ kind: "UpdateNode", id: parseId("copy"), patch: { visible: true } }]);
    const after = second(store.getDocument() as Document);
    // A percent with few decimals keeps a length to 0.01 px.
    expect(after.width).toBeCloseTo(40, 1);
    expect(after.height).toBeCloseTo(30, 1);
  });
});
