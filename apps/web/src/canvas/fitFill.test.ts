// V5-F08, 0.4.7: a side of a layer fitted to its content or filled into its parent.
import { beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, type Document, type Node } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { fitOrFill, sidesAt } from "./fitFill.ts";

const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });
const rect = (id: string, parent: string, box: ReturnType<typeof at>, over: Partial<Node> = {}) => boxNode(id, parent, [], { kind: "rect", geometry: box, ...over });

function run(nodes: Node[], id: string, how: "auto" | "fit" | "fill", axes = { x: true, y: true }) {
  const document: Document = boxDocument(nodes);
  const store = new DocumentStore({ document });
  const scene = null;
  const built = fitOrFill({ document: store.getDocument(), pageId: "pg", id, how, axes, sceneNodes: scene });
  if (built.ok && built.batch.operations.length > 0) expect(store.applyBatch(built.batch).ok).toBe(true);
  const node = (name: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === name)!;
  return { built, node };
}

beforeEach(() => setLocale("en"));

describe("sidesAt", () => {
  const size = { width: 200, height: 100 };

  it("finds a side 6 screen px in and out, and both at a corner", () => {
    expect(sidesAt({ x: 204, y: 50 }, size, 1)).toEqual({ x: true, y: false });
    expect(sidesAt({ x: 100, y: -5 }, size, 1)).toEqual({ x: false, y: true });
    expect(sidesAt({ x: 1, y: 99 }, size, 1)).toEqual({ x: true, y: true });
    expect(sidesAt({ x: 10, y: 50 }, size, 1)).toBeNull();
    expect(sidesAt({ x: 207, y: 50 }, size, 1)).toBeNull();
    expect(sidesAt({ x: 203, y: 50 }, size, 4)).toBeNull();
  });

  it("counts only outside on an axis shorter than 24 screen px, so the inside stays for editing", () => {
    const line = { width: 200, height: 18 };
    expect(sidesAt({ x: 100, y: 3 }, line, 1)).toBeNull();
    expect(sidesAt({ x: 100, y: 16 }, line, 1)).toBeNull();
    expect(sidesAt({ x: 100, y: -3 }, line, 1)).toEqual({ x: false, y: true });
    expect(sidesAt({ x: 100, y: 22 }, line, 1)).toEqual({ x: false, y: true });
    expect(sidesAt({ x: 100, y: 16 }, line, 2)).toEqual({ x: false, y: true });
  });
});

describe("fitOrFill", () => {
  it("hugs the content of an auto layout, on the asked axis", () => {
    const row = boxNode("f", null, ["a"], { geometry: at(0, 0, 400, 200), layout: { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } });
    const { node } = run([row, rect("a", "f", at(0, 0, 40, 40))], "f", "auto", { x: true, y: false });
    expect(node("f").size_mode).toEqual(["hug", "fixed"]);
  });

  it("takes the bounds of the layers of a free frame, which stay where they are", () => {
    const frame = boxNode("f", null, ["a", "b"], { geometry: at(100, 100, 400, 300) });
    const { node } = run([frame, rect("a", "f", at(20, 30, 100, 50)), rect("b", "f", at(160, 90, 60, 60))], "f", "auto");
    expect(node("f").geometry).toEqual(at(120, 130, 200, 120));
    expect([node("a").geometry.x, node("a").geometry.y, node("b").geometry.x, node("b").geometry.y]).toEqual([0, 0, 140, 60]);
  });

  it("fills the parent with a layer that holds nothing", () => {
    const frame = boxNode("f", null, ["a"], { geometry: at(0, 0, 400, 300) });
    const { node } = run([frame, rect("a", "f", at(20, 30, 100, 50))], "a", "auto", { x: true, y: false });
    expect(node("a").geometry).toEqual(at(0, 30, 400, 50));
  });

  it("says fill to a layer in an auto layout", () => {
    const column = boxNode("f", null, ["a"], { geometry: at(0, 0, 400, 300), layout: { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } });
    const { node } = run([column, rect("a", "f", at(0, 0, 100, 50))], "a", "fill");
    expect(node("a").size_mode).toEqual(["fill", "fill"]);
  });

  it("refuses where there is nothing to fill or to fit, and says why", () => {
    const frame = boxNode("f", null, [], { geometry: at(0, 0, 400, 300) });
    expect(run([frame], "f", "fill").built).toEqual({ ok: false, message: "This layer is not in another layer, so there is nothing to fill." });
    expect(run([boxNode("f", null, ["a"]), rect("a", "f", at(0, 0, 10, 10))], "a", "fit").built).toEqual({ ok: false, message: "This layer has no content to fit." });
  });
});

describe("fitOrFill, what it leaves alone", () => {
  const frame = (children: string[], over: Partial<Node> = {}) => boxNode("f", null, children, { geometry: at(0, 0, 400, 300), ...over });

  it("does not stretch an instance that was double-clicked, and fills it when asked", () => {
    const instance = rect("i", "f", at(10, 10, 100, 40), { kind: "instance" });
    const document = () => [frame(["i"]), instance];
    const scene = (how: "auto" | "fit" | "fill") =>
      fitOrFill({ document: boxDocument(document()), pageId: "pg", id: "i", how, axes: { x: true, y: true }, sceneNodes: null });
    for (const how of ["auto", "fit"] as const) {
      expect(scene(how)).toEqual({ ok: false, message: "An instance takes its size from its component, so it is not fitted. To fill its parent, use “Fill parent”." });
    }
    expect(scene("fill").ok).toBe(true);
  });

  it("fits a frame around a locked layer when nothing inside has to change", () => {
    const { built, node } = run([frame(["a"]), rect("a", "f", at(0, 0, 80, 60), { locked: true })], "f", "fit");
    expect(built.ok).toBe(true);
    expect(node("f").geometry).toMatchObject({ x: 0, y: 0, width: 80, height: 60 });
  });

  it("says which locked layer is in the way of a fit that would have to rewrite it", () => {
    const { built } = run([frame(["a"]), rect("a", "f", at(20, 0, 80, 60), { locked: true })], "f", "fit");
    expect(built).toEqual({ ok: false, message: "“a” inside is locked, and fitting would change its position in the frame. Unlock it first." });
  });

  it("stays within the smallest and largest size of a layer", () => {
    const filled = run([frame(["a"]), rect("a", "f", at(20, 20, 80, 60), { max: [200, 4000] })], "a", "fill", { x: true, y: false });
    expect(filled.node("a").geometry).toMatchObject({ x: 0, width: 200 });
    const fitted = run([frame(["a"], { min: [120, 0] }), rect("a", "f", at(20, 20, 80, 60))], "f", "fit");
    expect(fitted.node("f").geometry).toMatchObject({ x: 20, y: 20, width: 120, height: 60 });
  });

  it("records no step when everything is as asked already", () => {
    const { built } = run([frame(["a"], { geometry: at(0, 0, 80, 60) }), rect("a", "f", at(0, 0, 80, 60))], "f", "fit");
    expect(built).toMatchObject({ ok: true, batch: { operations: [] } });
  });
});
