// A side with a percent size that is set by hand: the percent goes, the other side keeps its own.
import { beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, type Document, type Node, type Operation } from "@layouthero/core";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { words } from "../test/realDoc.ts";
import { setLocale } from "../i18n/index.ts";
import { fitOrFill } from "./fitFill.ts";
import { groupSelectionCommand, reparentCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { resizeLayers } from "./keyResize.ts";
import { percentThatKeeps, withReleasedPercents } from "./percentByHand.ts";
import { putPasted, type PastePlace } from "./pastePlace.ts";
import { resizeOperations } from "./scaleLayers.ts";

const half = { percent: 50, of: "parent" } as const;
const frame = boxNode("f", null, ["a"], { geometry: { x: 0, y: 0, width: 600, height: 400, rotation: 0 }, layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } as unknown as Node["layout"] });
const layerA = (more: Partial<Node> = {}): Node =>
  boxNode("a", "f", [], { kind: "rect", geometry: { x: 0, y: 0, width: 100, height: 60, rotation: 0 }, size_rel: { width: half }, ...more });
const setup = (more: Partial<Node> = {}) => {
  const document = boxDocument([frame, layerA(more)]);
  const page = document.manifest.pages[0]!;
  // Drawn at half of the frame, whatever is stored.
  const sceneNodes = [{ id: "f", kind: "frame" as const, ...frame.geometry, painted: true }, { id: "a", kind: "rect" as const, ...page.nodes[1]!.geometry, width: 300, painted: true }];
  return { document, page, sceneNodes, batch: (operations: Operation[]) => ({ expected_revision: document.manifest.revision, operations }) };
};
const after = (document: Document, operations: Operation[]): Node => {
  const store = new DocumentStore({ document });
  const applied = applyCanvasCommand(store, { expected_revision: document.manifest.revision, operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "a")!;
};

beforeEach(() => setLocale("en"));

describe("a percent size and a size set by hand", () => {
  it("a handle takes the percent off the side it moves, also at the size that is stored underneath", () => {
    for (const width of [340, 100]) {
      const { document, page, sceneNodes } = setup();
      const node = after(document, resizeOperations(page, sceneNodes, new Map([["a", { x: 0, y: 0, width, height: 60 }]])));
      expect([node.geometry.width, node.size_rel]).toEqual([width, undefined]);
    }
  });

  it("a handle on the other side, or a move, leaves it", () => {
    const { document, page, sceneNodes } = setup();
    const node = after(document, resizeOperations(page, sceneNodes, new Map([["a", { x: 0, y: 0, width: 300, height: 90 }]])));
    expect([node.geometry.height, node.size_rel]).toEqual([90, { width: half }]);
  });

  it("keeps the percent of the other side", () => {
    const { document, page, sceneNodes } = setup({ size_rel: { width: half, height: half } });
    const node = after(document, resizeOperations(page, sceneNodes, new Map([["a", { x: 0, y: 0, width: 340, height: 60 }]])));
    expect(node.size_rel).toEqual({ height: half });
  });

  it("the keys start from the drawn size", () => {
    const { document, page, sceneNodes } = setup();
    const made = resizeLayers({ document, page, sceneNodes, selection: ["a"], dw: 10, dh: 0, locale: "en" });
    const node = after(document, made.batch!.operations);
    expect([node.geometry.width, node.size_rel]).toEqual([310, undefined]);
  });

  it("any other edit of the size takes it off too, once, and a batch that sets it itself is left alone", () => {
    const { document, batch } = setup();
    const id = { value: "a" };
    const wider: Operation = { kind: "UpdateNode", id, patch: { geometry: { x: 0, y: 0, width: 200, height: 60, rotation: 0 } } };
    expect(after(document, withReleasedPercents(document, batch([wider])).operations).size_rel).toBeUndefined();
    const own = batch([wider, { kind: "SetLayoutItem", id, set: { size_rel: { width: { percent: 25, of: "parent" } } } }]);
    expect(withReleasedPercents(document, own)).toBe(own);
    const moved = batch([{ kind: "UpdateNode", id, patch: { geometry: { x: 5, y: 0, width: 100, height: 60, rotation: 0 } } }]);
    expect(withReleasedPercents(document, moved)).toBe(moved);
  });

  it("making a percent side fixed forgets a range size that only becomes shown once it is fixed", () => {
    const { document, batch } = setup({
      size_mode: ["fill", "fixed"],
      width_overrides: [{ range_ids: [{ value: "narrow" }], set: { size: { width: 71 } } }],
    });
    document.manifest.breakpoints = [{ id: { value: "narrow" }, name: "Narrow", min_width: 0, max_width: 600 }];
    const id = { value: "a" };
    const operations: Operation[] = [
      { kind: "UpdateNode", id, patch: { size_mode: ["fixed", "fixed"], geometry: { x: 0, y: 0, width: 300, height: 60, rotation: 0 } } },
      { kind: "SetLayoutItem", id, set: { size_rel: null } },
    ];
    const node = after(document, withReleasedPercents(document, batch(operations)).operations);
    expect(node.width_overrides ?? []).toEqual([]);
  });

  it("a layer pasted on the page itself keeps the size it had there and no percent", () => {
    const { page } = setup();
    const node = { ...layerA(), id: { value: "copy" }, parent_id: null };
    const place = { parentId: null, before: null, flows: false, keepsPins: false, geometry: [{ x: 700, y: 0, width: 300, height: 60, rotation: 0 }] } as unknown as PastePlace;
    const [made] = putPasted([{ kind: "CreateNode", node, page_id: page.id }], page, ["copy"], place);
    expect(made).toMatchObject({ node: { geometry: { width: 300 } } });
    expect(made).not.toHaveProperty("node.size_rel");
  });

  it("a handle or a key on one side leaves the percent of the other through the whole way of an edit", () => {
    const { document, page, sceneNodes, batch } = setup({ size_rel: { height: half }, geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 } });
    // Drawn 300 x 200; 100 x 80 is stored.
    const scene = sceneNodes.map((box) => (box.id === "a" ? { ...box, width: 100, height: 200 } : box));
    const whole = (operations: Operation[]) => after(document, withReleasedPercents(document, batch(operations)).operations);
    const dragged = whole(resizeOperations(page, scene, new Map([["a", { x: 0, y: 0, width: 140, height: 200 }]])));
    expect([dragged.geometry.width, dragged.geometry.height, dragged.size_rel]).toEqual([140, 80, { height: half }]);
    const pressed = whole(resizeLayers({ document, page, sceneNodes: scene, selection: ["a"], dw: 10, dh: 0, locale: "en" }).batch!.operations);
    expect([pressed.geometry.width, pressed.geometry.height, pressed.size_rel]).toEqual([110, 80, { height: half }]);
  });

  describe("in another parent", () => {
    // `a` is half of the frame, 300 px; `b` stands beside it.
    const pair = (more: Partial<Node> = {}) => {
      const document = boxDocument([
        { ...frame, children: [{ value: "a" }, { value: "b" }] },
        layerA(more),
        boxNode("b", "f", [], { kind: "rect", geometry: { x: 300, y: 0, width: 40, height: 60, rotation: 0 } }),
      ]);
      const sceneNodes = [
        { id: "f", kind: "frame" as const, ...frame.geometry, painted: true },
        { id: "a", kind: "rect" as const, x: 0, y: 0, width: 300, height: 60, rotation: 0, painted: true },
        { id: "b", kind: "rect" as const, x: 300, y: 0, width: 40, height: 60, rotation: 0, painted: true },
      ];
      return { document, sceneNodes, pageId: document.manifest.pages[0]!.id.value };
    };
    const done = (document: Document, result: ReturnType<typeof groupSelectionCommand>) => {
      if (!result.ok) throw new Error(result.message);
      return after(document, withReleasedPercents(document, result.batch).operations);
    };

    it.each(["group", "frame"] as const)("a %s around it keeps the drawn size", (into) => {
      const { document, sceneNodes, pageId } = pair();
      const node = done(document, groupSelectionCommand({ document, pageId, selection: ["a", "b"], sceneNodes, into, makeId: () => "g" }));
      expect([node.geometry.width, node.size_rel]).toEqual([300, undefined]);
    });

    // The percent gives the length also of a side that is set to fill. With "fill" left on it, the next row stretches it.
    it("a side set to fill that a percent sized is fixed in a group, in a box around it alone, and in another row", () => {
      const { document, sceneNodes, pageId } = pair({ size_mode: ["fill", "fixed"] });
      const made = groupSelectionCommand({ document, pageId, selection: ["a"], sceneNodes, into: "frame", makeId: () => "g" });
      const grouped = done(document, made);
      expect([grouped.geometry.width, grouped.size_mode, grouped.size_rel]).toEqual([300, ["fixed", "fixed"], undefined]);
      // The box takes the place of the layer in the row, and is as long as it was.
      const modes = made.ok ? made.batch.operations.flatMap((operation) => (operation.kind === "UpdateNode" && operation.id.value === "g" && operation.patch.size_mode ? [operation.patch.size_mode] : [])) : [];
      expect(modes).toEqual([]);

      const other = structuredClone(document);
      other.manifest.pages[0]!.nodes.push(boxNode("row", null as never, [], { kind: "frame", layout: frame.layout, geometry: { x: 0, y: 300, width: 900, height: 200, rotation: 0 } }));
      other.manifest.pages[0]!.ordered_root_ids.push({ value: "row" });
      const moved = done(other, reparentCommand({ document: other, pageId, ids: ["a"], parentId: "row", index: 0, sceneNodes }));
      expect([moved.geometry.width, moved.size_mode, moved.size_rel]).toEqual([300, ["fixed", "fixed"], undefined]);
    });

    it("a box around a layer that fills up to a limit has the limit too, in the base and in a width range", () => {
      const { document, sceneNodes, pageId } = pair({ size_rel: undefined, size_mode: ["fill", "fixed"], min: [20, 5], max: [300, 90], width_overrides: [{ range_ids: [{ value: "phone" }], set: { max: [120, 80] } }] });
      document.manifest.breakpoints = [{ id: { value: "phone" }, name: "Phone", min_width: 0, max_width: 500 }];
      const made = groupSelectionCommand({ document, pageId, selection: ["a"], sceneNodes, into: "frame", makeId: () => "g" });
      done(document, made);
      const said = made.ok ? made.batch.operations.filter((operation) => "id" in operation && operation.id?.value === "g") : [];
      expect(said).toContainEqual({ kind: "UpdateNode", id: { value: "g" }, patch: { size_mode: ["fill", "fixed"], min: [20, 0], max: [300, 10000] } });
      expect(said).toContainEqual({ kind: "SetWidthOverride", id: { value: "g" }, range_ids: [{ value: "phone" }], set: { max: [120, 10000] } });
    });

    it("a percent of the main frame stays in a group", () => {
      const { document, sceneNodes, pageId } = pair({ size_rel: { width: { percent: 50, of: "main_frame" } } });
      const node = done(document, groupSelectionCommand({ document, pageId, selection: ["a", "b"], sceneNodes, makeId: () => "g" }));
      expect(node.size_rel).toEqual({ width: { percent: 50, of: "main_frame" } });
    });

    it.each(["none", "row"])("ungrouped into a frame with layout %s it keeps the drawn size", (kind) => {
      const layout = kind === "none" ? { kind: "none" as const } : frame.layout;
      const document = boxDocument([
        { ...frame, layout, children: [{ value: "g" }] },
        boxNode("g", "f", ["a"], { kind: "group", geometry: { x: 0, y: 0, width: 340, height: 60, rotation: 0 } }),
        { ...layerA(), parent_id: { value: "g" } },
      ]);
      const sceneNodes = [
        { id: "f", kind: "frame" as const, ...frame.geometry, painted: true },
        { id: "g", kind: "group" as const, x: 0, y: 0, width: 340, height: 60, rotation: 0, painted: true },
        { id: "a", kind: "rect" as const, x: 0, y: 0, width: 170, height: 60, rotation: 0, painted: true },
      ];
      const node = done(document, ungroupSelectionCommand({ document, pageId: document.manifest.pages[0]!.id.value, selection: ["g"], sceneNodes }));
      expect([node.geometry.width, node.size_rel]).toEqual([170, undefined]);
    });

    it("moved in the layer list it keeps the drawn size, and in its own parent the percent", () => {
      const { document, sceneNodes, pageId } = pair();
      const out = done(document, reparentCommand({ document, pageId, ids: ["a"], parentId: null, index: 0, sceneNodes }));
      expect([out.geometry.width, out.size_rel]).toEqual([300, undefined]);
      const along = done(document, reparentCommand({ document, pageId, ids: ["a"], parentId: "f", index: 1, sceneNodes }));
      expect([along.geometry.width, along.size_rel]).toEqual([100, { width: half }]);
    });
  });

  it("fit to content and fill take the percent off, also where the mode below is that already", () => {
    for (const [how, mode] of [["fill", "fill"], ["fit", "hug"]] as const) {
      for (const before of ["fixed", mode] as const) {
        const { document, sceneNodes } = setup({ kind: "text", ...words("Words"), size_mode: [before, "fixed"] });
        const made = fitOrFill({ document, pageId: document.manifest.pages[0]!.id.value, id: "a", how, axes: { x: true, y: false }, sceneNodes });
        if (!made.ok) throw new Error(made.message);
        const node = after(document, withReleasedPercents(document, made.batch).operations);
        expect([node.size_mode, node.size_rel]).toEqual([[mode, "fixed"], undefined]);
      }
    }
  });
});

describe("the percent that keeps a size", () => {
  it("is as short as the size allows", () => {
    expect(percentThatKeeps(336, 672)).toBe(50);
    expect(percentThatKeeps(100, 320)).toBe(31.25);
    expect(percentThatKeeps(260, 1016)).toBe(25.591);
    for (const room of [1, 7, 390, 1016, 1440, 9999]) for (const size of [0, 0.5, 33, 260, 1000]) {
      if (size / room <= 10) expect(Math.abs((percentThatKeeps(size, room) / 100) * room - size), `${size} of ${room}`).toBeLessThan(0.006);
    }
  });

  it("stays in 0 to 1000, and is half where there is no room", () => {
    expect(percentThatKeeps(5000, 10)).toBe(1000);
    for (const room of [0, null]) expect(percentThatKeeps(120, room)).toBe(50);
  });
});
