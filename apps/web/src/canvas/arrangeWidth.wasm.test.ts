/**
 * @vitest-environment node
 *
 * 0.5.2 "Arrange a new width" through the real lh_adapter.wasm: arranges every screen of the
 * starter kits at 390 px, applies all proposed overrides in one batch, verifies idempotency,
 * checks that overflow counts never increase, and checks 500-layer performance (< 300 ms).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import {
  DocumentStore,
  activeRange,
  arrangeOperations,
  arrangeWidth,
  boundNode,
  effectiveArtworkTheme,
  nodeForRange,
  parseId,
  validateStrict,
  widthOverrideBatch,
  type BreakpointRange,
  type Document,
  type Node,
  type UprightRect,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { EXAMPLE_KITS } from "../kits/starterKits.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { widthViewDocument } from "./widthViews.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const PHONE_WIDTH = 390;

function ensurePhoneRange(document: Document): { document: Document; rangeId: string } {
  const existing = activeRange(document.manifest.breakpoints ?? [], PHONE_WIDTH);
  if (existing) return { document, rangeId: existing.id.value };
  const range: BreakpointRange = { id: parseId("arrange-phone"), name: "Phone", min_width: 0, max_width: 640 };
  const store = new DocumentStore({ document });
  const res = store.applyBatch(widthOverrideBatch(document, { kind: "DefineBreakpoint", breakpoint: range }));
  if (!res.ok) throw new Error(res.error.message);
  return { document: store.getDocument(), rangeId: range.id.value };
}

function solveScreen(
  renderer: RustRenderer,
  pageId: string,
  rootId: string,
  width: number,
  height: number,
): (document: Document) => ReadonlyMap<string, UprightRect> {
  return (document) => {
    const copy = widthViewDocument(document, pageId, rootId, width)!;
    const scene = renderer.projectShapes(copy, width, Math.max(100, height));
    const boxes = new Map<string, UprightRect>();
    for (const node of scene.nodes) {
      boxes.set(node.id, { x: node.x, y: node.y, width: node.width, height: node.height });
    }
    return boxes;
  };
}

function countReachingOut(
  document: Document,
  pageId: string,
  rootId: string,
  rangeId: string,
  boxes: ReadonlyMap<string, UprightRect>,
): number {
  const page = document.manifest.pages.find((p) => p.id.value === pageId);
  const rootBox = boxes.get(rootId);
  if (!page || !rootBox) return 0;
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  const theme = effectiveArtworkTheme(document);
  const seen = new Set<string>();
  let count = 0;
  const walk = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = byId.get(id);
    if (!node) return;
    const effective = boundNode(document, nodeForRange(node, rangeId), theme);
    if (!effective.visible) return;
    if (id !== rootId) {
      const box = boxes.get(id);
      if (box && (box.x < rootBox.x - 0.01 || box.x + box.width > rootBox.x + rootBox.width + 0.01)) {
        count += 1;
      }
    }
    if (node.kind === "instance") return;
    for (const childId of node.children) walk(childId.value);
  };
  walk(rootId);
  return count;
}

withWasm("arrangeWidth (real wasm)", () => {
  it("arranges every starter kit screen at 390 px, reduces or keeps overflow, and is idempotent", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const rows: { kit: string; screen: string; screenWidth: number; items: number; before: number; after: number }[] = [];
    try {
      for (const kit of EXAMPLE_KITS) {
        const prepared = ensurePhoneRange(kit.document);
        let doc = prepared.document;
        const rangeId = prepared.rangeId;
        for (const page of doc.manifest.pages) {
          const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
          for (const rootRef of page.ordered_root_ids) {
            const root = byId.get(rootRef.value);
            if (!root) continue;
            const solve = solveScreen(renderer, page.id.value, root.id.value, PHONE_WIDTH, root.geometry.height);
            const boxesBefore = solve(doc);
            const before = countReachingOut(doc, page.id.value, root.id.value, rangeId, boxesBefore);

            const proposal = arrangeWidth({
              document: doc,
              page_id: page.id,
              root_id: root.id,
              range_id: rangeId,
              width: PHONE_WIDTH,
              solve,
            });

            let afterDoc = doc;
            if (proposal.items.length > 0) {
              const store = new DocumentStore({ document: doc });
              const ops = arrangeOperations(doc, rangeId, proposal.items);
              const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: ops });
              expect(applied.ok, `${kit.id}/${root.name}: ${applied.ok ? "" : applied.error.message}`).toBe(true);
              afterDoc = store.getDocument();
              expect(validateStrict(afterDoc).ok).toBe(true);
            }

            const boxesAfter = proposal.items.length > 0 ? solve(afterDoc) : boxesBefore;
            const after = countReachingOut(afterDoc, page.id.value, root.id.value, rangeId, boxesAfter);
            expect(after).toBeLessThanOrEqual(before);

            const second = arrangeWidth({
              document: afterDoc,
              page_id: page.id,
              root_id: root.id,
              range_id: rangeId,
              width: PHONE_WIDTH,
              solve,
            });
            expect(second.items).toEqual([]);

            rows.push({
              kit: kit.id,
              screen: root.name,
              screenWidth: root.geometry.width,
              items: proposal.items.length,
              before,
              after,
            });
          }
        }
      }

      console.table(rows);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("arranges a 500-layer screen in under 300 ms, median of five", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const childIds: string[] = [];
      const nodes: Node[] = [];
      const root = boxNode("root", null, [], {
        geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
        size_mode: ["fixed", "hug"],
        layout: { kind: "column", gap: 32, padding: { top: 32, right: 32, bottom: 32, left: 32 }, align: "start" },
      });
      nodes.push(root);
      // 1 root + 99 rows * (1 row + 4 rects) + 4 extra rects = 500 layers
      for (let r = 0; r < 99; r += 1) {
        const rowId = `row-${r}`;
        const rowChildren = [0, 1, 2, 3].map((c) => `cell-${r}-${c}`);
        childIds.push(rowId);
        nodes.push(
          boxNode(rowId, "root", rowChildren, {
            size_mode: ["fill", "hug"],
            layout: { kind: "row", gap: 30, padding: { top: 28, right: 28, bottom: 28, left: 28 }, align: "start" },
          }),
        );
        for (const cid of rowChildren) {
          nodes.push(boxNode(cid, rowId, [], { geometry: { x: 0, y: 0, width: 120, height: 24, rotation: 0 } }));
        }
      }
      for (let e = 0; e < 4; e += 1) {
        const eid = `extra-${e}`;
        childIds.push(eid);
        nodes.push(boxNode(eid, "root", [], { geometry: { x: 0, y: 0, width: 420, height: 24, rotation: 0 } }));
      }
      root.children = childIds.map(parseId);
      expect(nodes).toHaveLength(500);

      const base = boxDocument(nodes);
      base.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 640 }];
      const pageId = base.manifest.pages[0]!.id.value;
      const engine = solveScreen(renderer, pageId, "root", PHONE_WIDTH, 900);
      let times = 0;
      const solve: typeof engine = (document) => {
        times += 1;
        return engine(document);
      };

      // Warm up WASM once so timing measures arrangeWidth + layout passes rather than cold-start JIT.
      engine(base);

      const elapsed: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        times = 0;
        const started = performance.now();
        const proposal = arrangeWidth({
          document: base,
          page_id: pageId,
          root_id: "root",
          range_id: "phone",
          width: PHONE_WIDTH,
          solve,
        });
        elapsed.push(performance.now() - started);
        expect(proposal.items.length).toBeGreaterThan(0);
        // Once at the start, once for paddings and gaps, once for each of the two levels that change.
        expect(times).toBe(4);
      }
      // One run says as much about the machine as about the code; the first one, before the code is compiled, has a limit of its own.
      expect(elapsed[0]).toBeLessThan(600);
      expect([...elapsed].sort((a, b) => a - b)[2]).toBeLessThan(300);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("reduces overflow to zero on wide desktop screens without existing phone overrides", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const kit of EXAMPLE_KITS.filter((k) => k.id === "example-landing" || k.id === "example-dashboard")) {
        const doc = structuredClone(kit.document);
        for (const page of doc.manifest.pages) {
          for (const node of page.nodes) delete node.width_overrides;
        }
        const prepared = ensurePhoneRange(doc);
        const page = prepared.document.manifest.pages[0]!;
        const root = page.nodes.find((n) => n.id.value === page.ordered_root_ids[0]!.value)!;
        const solve = solveScreen(renderer, page.id.value, root.id.value, PHONE_WIDTH, root.geometry.height);
        const before = countReachingOut(prepared.document, page.id.value, root.id.value, prepared.rangeId, solve(prepared.document));
        expect(before).toBeGreaterThan(0);

        const proposal = arrangeWidth({
          document: prepared.document,
          page_id: page.id,
          root_id: root.id,
          range_id: prepared.rangeId,
          width: PHONE_WIDTH,
          solve,
        });
        expect(proposal.items.length).toBeGreaterThan(0);

        const store = new DocumentStore({ document: prepared.document });
        const res = store.applyBatch({
          expected_revision: store.getRevision(),
          operations: arrangeOperations(prepared.document, prepared.rangeId, proposal.items),
        });
        expect(res.ok).toBe(true);
        const afterDoc = store.getDocument();
        expect(validateStrict(afterDoc).ok).toBe(true);

        const after = countReachingOut(afterDoc, page.id.value, root.id.value, prepared.rangeId, solve(afterDoc));
        expect(after).toBe(0);
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  describe("small screens", () => {
    const pad = { top: 0, right: 0, bottom: 0, left: 0 };
    const box = (width: number, height: number) => ({ geometry: { x: 0, y: 0, width, height, rotation: 0 } });
    const flow = (kind: "row" | "column", over: Record<string, unknown> = {}) => ({ layout: { kind, gap: 0, padding: pad, align: "start", ...over } as Node["layout"] });
    const words = (characters: string) => ({ kind: "text" as const, text: { characters, font_size: 20, font_id: "inter-regular-4.0" } as Node["text"] });
    const LONG = "A long line of words that no phone can hold on one line, whatever it does with it";

    /** Arranges a screen of 1440 px at 390 px and gives the boxes and layers after all is applied. */
    async function arranged(nodes: Node[], items: string[], skipped: string[] = []) {
      const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      try {
        const doc = boxDocument(nodes);
        doc.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 640 }];
        const pageId = doc.manifest.pages[0]!.id.value;
        const solve = solveScreen(renderer, pageId, "root", PHONE_WIDTH, 900);
        const proposal = arrangeWidth({ document: doc, page_id: pageId, root_id: "root", range_id: "phone", width: PHONE_WIDTH, solve });
        expect(proposal.items.map((item) => item.key)).toEqual(items);
        expect(proposal.skipped.map((item) => `${item.node_id.value}:${item.reason}`)).toEqual(skipped);
        const store = new DocumentStore({ document: doc });
        if (items.length > 0) {
          const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: arrangeOperations(doc, "phone", proposal.items) });
          expect(applied.ok, applied.ok ? "" : applied.error.message).toBe(true);
        }
        const after = store.getDocument();
        expect(validateStrict(after).ok).toBe(true);
        expect(arrangeWidth({ document: after, page_id: pageId, root_id: "root", range_id: "phone", width: PHONE_WIDTH, solve }).items).toEqual([]);
        return { boxes: solve(after), layer: (id: string) => nodeForRange(after.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!, "phone") };
      } finally {
        renderer.dispose();
      }
    }
    const screen = (children: string[], over: Partial<Node> = {}) => boxNode("root", null, children, { ...box(1440, 900), ...flow("column"), ...over });

    it("breaks a line of text that hugs its words, also inside a frame that hugs the text", async () => {
      const { boxes } = await arranged(
        [screen(["t", "tag"]), boxNode("t", "root", [], { ...words(LONG), size_mode: ["hug", "hug"] }), boxNode("tag", "root", ["label"], { ...flow("row", { padding: { top: 8, right: 8, bottom: 8, left: 8 } }), size_mode: ["hug", "hug"] }), boxNode("label", "tag", [], { ...words(LONG), size_mode: ["hug", "hug"] })],
        ["t:fill", "tag:fill", "label:fill"],
      );
      expect(boxes.get("t")!.width).toBe(390);
      expect(boxes.get("t")!.height).toBeGreaterThan(48);
      expect(boxes.get("label")!.width).toBe(374);
    });

    it("gives a text of fixed size the height of its new lines", async () => {
      const { boxes, layer } = await arranged([screen(["t"]), boxNode("t", "root", [], { ...words(LONG), ...box(760, 26), size_mode: ["fixed", "fixed"] })], ["t:fill"]);
      expect(layer("t").size_mode).toEqual(["fill", "hug"]);
      expect(boxes.get("t")!.height).toBeGreaterThan(48);
    });

    it("narrows a wide layer inside a wide layer in one go", async () => {
      const { boxes } = await arranged(
        [screen(["a"]), boxNode("a", "root", ["b"], { ...box(1200, 200), ...flow("column"), size_mode: ["fixed", "hug"] }), boxNode("b", "a", ["c"], { ...box(1100, 200), ...flow("column"), size_mode: ["fill", "hug"] }), boxNode("c", "b", [], box(800, 40))],
        ["a:fill", "c:fill"],
      );
      expect(boxes.get("c")!.width).toBe(390);
    });

    it("keeps what a row says about each direction when it becomes a column", async () => {
      const row = (id: string, over: Record<string, unknown>) => [boxNode(id, "root", [`${id}1`, `${id}2`], { ...flow("row", over), size_mode: ["fill", "hug"] }), boxNode(`${id}1`, id, [], { ...box(60, 20), size_mode: ["fill", "fixed"], min: [250, 0] }), boxNode(`${id}2`, id, [], box(200, 40))];
      const { boxes, layer } = await arranged(
        [screen(["mid", "both", "base"]), ...row("mid", { align: "center", distribute: "between" }), ...row("both", { align: "center" }), ...row("base", { baseline: true })],
        ["mid:column", "both:column", "base:column"],
      );
      expect(boxes.get("mid2")!.x).toBe(0);
      expect(boxes.get("both2")!.x).toBe(95);
      expect(layer("base").layout).not.toHaveProperty("baseline");
    });

    it("keeps the height of cards that filled the height of their row", async () => {
      const nodes = (over: Partial<Node> = {}) => [
        screen(["cards"]),
        boxNode("cards", "root", ["one", "two"], { ...flow("row"), size_mode: ["fill", "hug"] }),
        boxNode("one", "cards", ["in"], { ...flow("column"), size_mode: ["fill", "fill"], min: [300, 0], ...over }),
        boxNode("in", "one", [], box(50, 70)),
        boxNode("two", "cards", [], { ...box(100, 120), size_mode: ["fixed", "fill"] }),
      ];
      const { boxes } = await arranged(nodes(), ["cards:column"]);
      expect(boxes.get("one")!.height).toBe(70);
      expect(boxes.get("two")!.height).toBe(120);
      expect(boxes.get("cards")!.height).toBe(190);
      // One that may not be changed keeps the row as it is.
      await arranged(nodes({ locked: true }), [], ["one:locked"]);
    });

    const swatches = (ids: string[], parent: string) => ids.map((swatch) => boxNode(swatch, parent, [], box(104, 104)));
    const four = ["s1", "s2", "s3", "s4"];

    it("wraps a row inside a row that becomes a column, and keeps the size of what then fits", async () => {
      const { boxes, layer } = await arranged(
        [
          screen(["story"], flow("column", { padding: { top: 16, right: 24, bottom: 16, left: 24 } })),
          boxNode("story", "root", ["photo", "side"], { ...box(1392, 420), ...flow("row", { gap: 24 }), size_mode: ["fill", "hug"] }),
          boxNode("photo", "story", [], { ...box(620, 420), size_mode: ["fill", "fixed"], min: [240, 0] }),
          boxNode("side", "story", ["glazes"], { ...box(600, 420), ...flow("column"), size_mode: ["fill", "hug"] }),
          boxNode("glazes", "side", four, { ...box(464, 104), ...flow("row", { gap: 16 }), size_mode: ["fill", "hug"] }),
          ...swatches(four, "glazes"),
        ],
        ["story:column", "glazes:wrap"],
      );
      expect(layer("s1").size_mode).toEqual(["fixed", "fixed"]);
      expect(four.map((swatch) => [boxes.get(swatch)!.width, boxes.get(swatch)!.height])).toEqual([[104, 104], [104, 104], [104, 104], [104, 104]]);
      // Two or three beside each other, not one under the other.
      expect(boxes.get("s2")!.y).toBe(boxes.get("s1")!.y);
      expect(boxes.get("s4")!.y).toBeGreaterThan(boxes.get("s1")!.y);
    });

    it("leaves a row inside a row alone when it fits once the outer one is a column", async () => {
      const two = ["s1", "s2"];
      const { boxes } = await arranged(
        [
          screen(["story"]),
          boxNode("story", "root", ["photo", "side"], { ...box(1440, 420), ...flow("row"), size_mode: ["fill", "hug"] }),
          boxNode("photo", "story", [], { ...box(620, 420), size_mode: ["fill", "fixed"], min: [240, 0] }),
          boxNode("side", "story", ["glazes"], { ...box(600, 420), ...flow("column"), size_mode: ["fill", "hug"] }),
          boxNode("glazes", "side", two, { ...box(224, 104), ...flow("row", { gap: 16 }), size_mode: ["fill", "hug"] }),
          ...swatches(two, "glazes"),
        ],
        ["story:column"],
      );
      expect(boxes.get("s2")!.x).toBe(120);
    });

    it("judges what stands in a grid by the columns the grid gets", async () => {
      const cards = ["c1", "c2", "c3"];
      const { boxes } = await arranged(
        [
          screen(["grid"]),
          boxNode("grid", "root", cards, { ...box(1440, 200), layout: { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: pad, align: "start" } as Node["layout"], size_mode: ["fill", "hug"] }),
          ...cards.flatMap((card) => [
            boxNode(card, "grid", [`${card}a`], { ...box(400, 40), ...flow("column"), size_mode: ["fill", "hug"] }),
            boxNode(`${card}a`, card, [], box(180, 40)),
          ]),
        ],
        ["grid:columns"],
      );
      expect(boxes.get("c1a")!.width).toBe(180);
    });

    it("lets a section of fixed height, and the screen around it, grow with what now stands below it", async () => {
      const { boxes } = await arranged(
        [
          screen(["section", "foot"], box(1440, 300)),
          boxNode("section", "root", ["inner"], { ...box(1440, 200), ...flow("column"), size_mode: ["fill", "fixed"] }),
          boxNode("inner", "section", ["a", "b"], { ...box(1440, 180), ...flow("row"), size_mode: ["fill", "fixed"] }),
          boxNode("a", "inner", [], box(380, 180)),
          boxNode("b", "inner", [], box(380, 180)),
          boxNode("foot", "root", [], box(100, 80)),
        ],
        ["inner:wrap", "root:hug", "section:hug", "inner:hug"],
      );
      expect(boxes.get("inner")!.height).toBe(360);
      expect(boxes.get("section")!.height).toBe(360);
      expect(boxes.get("root")!.height).toBe(440);
    });
  });
});
