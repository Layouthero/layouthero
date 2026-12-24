import { expect, it } from "vitest";
import { DocumentStore, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { fillColourOf, fillOperations } from "./fillCommand.ts";
import { previewDocument } from "./previewDocument.ts";

it("one colour for all layers: each keeps its opacity, a single fill layer is recoloured, other fills stay", () => {
  const half = { ...layer("rect", "Half", [0, 0, 10, 10]), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 100 } } as Node;
  const fill = { id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 9, g: 9, b: 9, a: 200 } } };
  const store = new DocumentStore({
    document: documentOf("Fill", [
      [half, { ...layer("ellipse", "Stack", [20, 0, 10, 10]), surface: { fills: [fill] } } as Node, layer("rect", "Empty", [40, 0, 10, 10]), layer("text", "Text", [0, 40, 80, 20], { ...words("Hi"), rgb: [0, 0, 0] }), layer("group", "Group", [0, 80, 10, 10])],
    ]),
  });
  const before = store.getDocument();
  const nodes = before.manifest.pages[0]!.nodes;
  expect(nodes.map((node) => fillColourOf(before, node, "light"))).toEqual([{ r: 1, g: 2, b: 3, a: 100 }, { r: 9, g: 9, b: 9, a: 200 }, null, { r: 0, g: 0, b: 0, a: 255 }, undefined]);

  const operations = fillOperations(before, nodes, { r: 200, g: 0, b: 0, a: 1 }, "light");
  const shown = previewDocument(before, "page-1", operations)!;
  expect(applyCanvasCommand(store, { expected_revision: 1, operations }).ok).toBe(true);
  const after = store.getDocument();
  expect(after.manifest.pages[0]!.nodes.map((node) => fillColourOf(after, node, "light")?.a)).toEqual([100, 200, 255, 255, undefined]);
  expect(after.manifest.pages[0]!.nodes.slice(0, 4).every((node) => fillColourOf(after, node, "light")?.r === 200)).toBe(true);
  expect(shown.manifest.pages, "the picture while it is dragged is what is stored in the end").toEqual(after.manifest.pages);
  expect(fillOperations(after, after.manifest.pages[0]!.nodes, { r: 200, g: 0, b: 0, a: 1 }, "light")).toEqual([]);
  store.undo();
  expect(store.getDocument().manifest.pages).toEqual(before.manifest.pages);
});
