// V5-F08, 0.4.7: frames that links connect are laid out in columns, in the order a viewer reaches them.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type PrototypeLink } from "@layouthero/core";
import { arrangeByLinks, linkArrangeCommand, type LinkFrame } from "./linkArrange.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";

const frame = (id: string, x: number, y: number, over: Partial<LinkFrame> = {}): LinkFrame => ({ id, x, y, width: 200, height: 100, locked: false, ...over });

/** The frames after the arrangement, as "x,y". */
function arranged(frames: LinkFrame[], links: Array<[string, string]>, start?: string): Record<string, string> {
  const { places } = arrangeByLinks({ frames, links, start, whole: true });
  return Object.fromEntries(frames.map((item) => [item.id, `${places.get(item.id)?.x ?? item.x},${places.get(item.id)?.y ?? item.y}`]));
}

describe("V5-F08: arrange by links", () => {
  it("puts a chain in columns 80 apart, from the top left of the linked frames", () => {
    expect(arranged([frame("a", 500, 300), frame("b", 100, 900), frame("c", 800, 100)], [["a", "b"], ["b", "c"]])).toEqual({
      a: "100,100",
      b: "380,100",
      c: "660,100",
    });
  });

  it("stacks a column 48 apart, in the order of the frames that lead there", () => {
    // From a to b and c; b is above c. The frame b leads to comes above the one c leads to, wherever they were.
    const frames = [frame("a", 0, 0), frame("b", 300, 0), frame("c", 300, 400), frame("from-c", 900, 0), frame("from-b", 900, 500)];
    expect(arranged(frames, [["a", "b"], ["a", "c"], ["c", "from-c"], ["b", "from-b"]])).toEqual({
      a: "0,0",
      b: "280,0",
      c: "280,148",
      "from-b": "560,0",
      "from-c": "560,148",
    });
  });

  it("counts a frame in the column of its shortest way, and a link back changes nothing", () => {
    const frames = [frame("a", 0, 0), frame("b", 10, 200), frame("c", 20, 400)];
    expect(arranged(frames, [["a", "b"], ["a", "c"], ["b", "c"], ["c", "a"]], "a")).toEqual({ a: "0,0", b: "280,0", c: "280,148" });
  });

  it("begins at the start frame, and puts frames it does not reach from where nothing leads to them", () => {
    const frames = [frame("a", 0, 0), frame("b", 300, 0), frame("c", 600, 0)];
    expect(arranged(frames, [["a", "b"], ["b", "c"]], "b")).toEqual({ a: "0,148", b: "0,0", c: "280,0" });
  });

  it("takes the top left frame of a ring without a start", () => {
    const frames = [frame("a", 400, 400), frame("b", 0, 100)];
    expect(arranged(frames, [["a", "b"], ["b", "a"]])).toEqual({ b: "0,100", a: "280,100" });
  });

  it("enters a ring before what the ring leads to, also when that stands further left", () => {
    const frames = [frame("after", 0, 0), frame("a", 500, 0), frame("b", 900, 0)];
    expect(arranged(frames, [["a", "b"], ["b", "a"], ["b", "after"]])).toEqual({ a: "0,0", b: "280,0", after: "560,0" });
  });

  it("uses the width of the widest frame of a column, and each height in turn", () => {
    const frames = [frame("a", 0, 0, { width: 320, height: 500 }), frame("b", 0, 600, { width: 390, height: 300 }), frame("c", 500, 0), frame("d", 900, 0)];
    expect(arranged(frames, [["a", "c"], ["b", "d"]])).toEqual({ a: "0,0", b: "0,548", c: "470,0", d: "470,148" });
  });

  it("leaves a frame without links, and goes below it rather than over it", () => {
    const frames = [frame("a", 0, 0), frame("b", 0, 300), frame("alone", 250, 50)];
    const after = arranged(frames, [["a", "b"]]);
    expect(after.alone).toBe("250,50");
    expect(after).toMatchObject({ a: "0,198", b: "280,198" });
  });

  it("arranges screens on the background behind them, rather than below it", () => {
    const frames = [frame("board", -100, -100, { width: 2000, height: 2000 }), frame("a", 0, 0), frame("b", 600, 500)];
    expect(arranged(frames, [["a", "b"]])).toEqual({ board: "-100,-100", a: "0,0", b: "280,0" });
  });

  it("goes below a layer behind the screens that they would only partly stand on again", () => {
    // Both screens stand on the strip; side by side only the first still would.
    const frames = [frame("strip", 0, 0, { width: 220, height: 400 }), frame("a", 10, 10), frame("b", 10, 200)];
    expect(arranged(frames, [["a", "b"]])).toEqual({ strip: "0,0", a: "10,448", b: "290,448" });
  });

  it("leaves a locked frame, counts it on the way, and says how many stayed", () => {
    const frames = [frame("a", 0, 0), frame("b", 1000, 1000, { locked: true }), frame("c", 0, 300)];
    const result = arrangeByLinks({ frames, links: [["a", "b"], ["b", "c"]], whole: true });
    expect(result.stayed).toBe(1);
    expect(result.linked).toBe(3);
    expect(result.places.has("b")).toBe(false);
    // The column of b has nothing to hold, so it takes no room.
    expect(result.places.get("c")).toEqual({ x: 280, y: 0 });
  });

  it("answers that nothing is linked", () => {
    expect(arrangeByLinks({ frames: [frame("a", 0, 0), frame("b", 300, 0)], links: [], whole: true })).toEqual({ places: new Map(), stayed: 0, linked: 0 });
  });

  it("does nothing the second time", () => {
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    for (let run = 0; run < 3000; run += 1) {
      const frames = Array.from({ length: 3 + random(8) }, (_, index) =>
        frame(`f${index}`, random(2000), random(2000), { width: 100 + random(300), height: 80 + random(300), locked: random(8) === 0 }),
      );
      const links = Array.from({ length: random(12) }, (): [string, string] => [`f${random(frames.length)}`, `f${random(frames.length)}`]);
      const start = random(2) === 0 ? `f${random(frames.length)}` : undefined;
      const first = arrangeByLinks({ frames, links, start, whole: true });
      const moved = frames.map((item) => ({ ...item, ...first.places.get(item.id) }));
      expect(arrangeByLinks({ frames: moved, links, start, whole: true }).places, `run ${run}`).toEqual(new Map());
      // No moved frame lies over another.
      const linked = new Set(links.filter(([from, to]) => from !== to).flat());
      for (const one of moved.filter((item) => linked.has(item.id) && !item.locked)) {
        const over = moved.filter((other) => other.id !== one.id && one.x < other.x + other.width && other.x < one.x + one.width && one.y < other.y + other.height && other.y < one.y + one.height);
        expect(over, `run ${run} ${one.id}`).toEqual([]);
      }
    }
  });
});

describe("V5-F08: the command that arranges by links", () => {
  const top = (id: string, x: number, y: number, children: string[] = [], locked = false, rotation = 0) =>
    boxNode(id, null, children, { kind: "frame", locked, geometry: { x, y, width: 200, height: 300, rotation } });
  const link = (id: string, from: string, to: string, action?: PrototypeLink["action"]): PrototypeLink => ({
    id: parseId(id), source_node_id: parseId(from), trigger: "click", target_frame_id: parseId(to), ...(action ? { action } : {}), ...(action === "open_overlay" ? { overlay: { modal: true, position: "center" } } : {}),
  });

  const shop = () => [top("home", 500, 40, ["buy"]), boxNode("buy", "home", [], { kind: "rect" }), top("cart", 20, 700), top("pay", 90, 90), boxNode("note", null, [], { kind: "rect", geometry: { x: 2000, y: 2000, width: 50, height: 50, rotation: 0 } })];

  function open(links: PrototypeLink[], nodes = shop()) {
    setLocale("en");
    const document = boxDocument(nodes);
    document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
    document.manifest.pages[0]!.prototype = { start_frame_id: parseId("home"), links };
    const store = new DocumentStore({ document });
    const places = () => Object.fromEntries(store.getDocument().manifest.pages[0]!.nodes.filter((node) => !node.parent_id).map((node) => [node.id.value, `${node.geometry.x},${node.geometry.y}`]));
    const run = () => linkArrangeCommand({ document: store.getDocument(), pageId: store.getDocument().manifest.pages[0]!.id.value, sceneNodes: null, whole: true });
    return { store, places, run };
  }

  it("moves the linked frames as one step, from a link of a layer inside a frame", () => {
    const { store, places, run } = open([link("l1", "buy", "cart"), link("l2", "cart", "pay", "open_overlay")]);
    const before = places();
    const built = run();
    if (!built.ok) throw new Error(built.message);
    expect(built.message).toBe("Arranged by links. Frames moved: 3.");
    expect(store.applyBatch(built.batch).ok).toBe(true);
    expect(places()).toEqual({ home: "20,40", cart: "300,40", pay: "580,40", note: "2000,2000" });
    store.undo();
    expect(places()).toEqual(before);
  });

  it("does nothing the second time with a turned screen, whose corner is not exact", () => {
    // Two rings and no start frame: both are entered in the first column, one under the other.
    const { store, run } = open([link("l1", "a", "b"), link("l2", "b", "a"), link("l3", "c", "d"), link("l4", "d", "c")], [
      top("a", 0, 0),
      top("b", 700, 0),
      top("c", 100, 900, [], false, 5),
      top("d", 700, 900),
    ]);
    const first = run();
    if (!first.ok) throw new Error(first.message);
    expect(store.applyBatch(first.batch).ok).toBe(true);
    const second = run();
    expect(second.ok && second.batch.operations).toEqual([]);
  });

  it("counts a hidden screen on the way, without moving it", () => {
    const { store, places, run } = open([link("l1", "home", "cart"), link("l2", "cart", "pay")], [top("home", 0, 0), { ...top("cart", 700, 0), visible: false }, top("pay", 100, 900)]);
    const built = run();
    if (!built.ok) throw new Error(built.message);
    expect(built.message).toBe("Arranged by links. Frames moved: 1.");
    expect(store.applyBatch(built.batch).ok).toBe(true);
    // The column of the hidden screen holds nothing that moves, so it takes no room.
    expect(places()).toEqual({ home: "0,0", cart: "700,0", pay: "280,0" });
  });

  it("says that nothing is linked, also when the only link stays in its frame", () => {
    const { run } = open([link("l1", "buy", "home", "close_overlay")]);
    expect(run()).toEqual({ ok: false, message: "No links lead from one frame of this page to another." });
  });
});
