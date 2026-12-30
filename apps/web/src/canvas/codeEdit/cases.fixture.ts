// The document the cases of `cases.json` edit: one frame with what code can and cannot change.
import { parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { documentOf, layer, words } from "../../test/realDoc.ts";

const padding = { top: 16, right: 16, bottom: 16, left: 16 };

export function cardDocument(): Document {
  const accent: Token = { id: parseId("accent"), name: "Accent", kind: { kind: "color" }, value: { r: 10, g: 20, b: 200, a: 255 }, alias: null };
  const label = layer("text", "label", [0, 0, 100, 24], { inside: "button", size_mode: ["hug", "hug"], rgb: [255, 255, 255], ...words("Send") });
  const root = layer("frame", "button", [0, 0, 120, 40], { layout: { kind: "row", gap: 0, padding: { top: 8, right: 12, bottom: 8, left: 12 }, align: "center" }, rgb: [0, 0, 0] });
  root.children.push(label.id);
  const component: Component = { id: parseId("button-c"), name: "Button", root_node_id: parseId("button"), nodes: [root, label], overrides_whitelist: ["label.text.characters"] };
  const nodes: Node[] = [
    layer("frame", "card", [0, 0, 320, 480], { layout: { kind: "column", gap: 8, padding, align: "start" }, rgb: [255, 255, 255] }),
    layer("text", "title", [0, 0, 288, 32], { inside: "card", size_mode: ["fill", "hug"], rgb: [20, 20, 20], ...words("Hello world", 24) }),
    layer("text", "rich", [0, 0, 288, 24], {
      inside: "card",
      size_mode: ["fill", "hug"],
      rgb: [20, 20, 20],
      text: { ...words("One two three").text, runs: [{ start: 4, end: 7, font_weight: 700 }, { start: 8, end: 13, underline: true }] },
    }),
    layer("rect", "chip", [0, 0, 64, 24], { inside: "card", token_bindings: { fill: parseId("accent") }, rgb: [1, 2, 3] }),
    layer("rect", "seal", [0, 0, 64, 24], { inside: "card", locked: true, rgb: [200, 0, 0] }),
    layer("rect", "secret", [0, 0, 64, 24], { inside: "card", semantic_role: "private", rgb: [0, 200, 0] }),
    layer("frame", "row", [0, 0, 288, 40], { inside: "card", layout: { kind: "row", gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
    layer("rect", "a", [0, 0, 20, 20], { inside: "row", rgb: [1, 1, 1] }),
    layer("rect", "b", [0, 0, 20, 20], { inside: "row", rgb: [2, 2, 2] }),
    layer("instance", "send", [0, 0, 0, 0], { inside: "card", component_ref: parseId("button-c") }),
    layer("frame", "free", [0, 0, 100, 60], { inside: "card" }),
    layer("rect", "dot", [5, 6, 10, 10], { inside: "free", rgb: [3, 3, 3] }),
    layer("frame", "boxed", [0, 0, 100, 60], { inside: "card", rgb: [9, 9, 9] }),
    layer("rect", "hidden-in-boxed", [0, 0, 10, 10], { inside: "boxed", semantic_role: "private" }),
  ];
  return documentOf("Card", [nodes], [component], [accent]);
}
