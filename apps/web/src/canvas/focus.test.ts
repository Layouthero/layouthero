// V5-F11: what "Show only selection" shows, and that it leaves the document as it is.
import { describe, expect, it } from "vitest";
import { parseId, type Node, type NodeKind, type Page } from "@layouthero/core";
import { enterFocus, focusPage, focusStands, hiddenInFocus } from "./focus.ts";
import { kindsOfLayer } from "./layerKinds.ts";

function node(id: string, kind: NodeKind, parent: string | null = null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}
function pageOf(...nodes: Node[]): Page {
  const full = nodes.map((item) => ({ ...item, children: nodes.filter((other) => other.parent_id?.value === item.id.value).map((other) => other.id) }));
  return { id: parseId("page"), name: "Page", nodes: full, ordered_root_ids: full.filter((item) => !item.parent_id).map((item) => item.id) };
}
const mask = (id: string) => ({ surface: { mask: { kind: "alpha" as const, mask_id: id } } });

const page = pageOf(
  node("screen", "frame"),
  node("card", "frame", "screen"),
  node("title", "text", "card"),
  node("price", "text", "card", mask("shape")),
  node("shape", "rect", "card"),
  node("footer", "rect", "screen"),
  node("other", "frame"),
  node("inOther", "rect", "other"),
);

describe("Show only selection", () => {
  it("shows the chosen layers, what is in them and the frames around them", () => {
    const focus = enterFocus(page, ["card"])!;
    expect([...hiddenInFocus(page, focus)].sort()).toEqual(["footer", "inOther", "other"]);
  });

  it("keeps the mask of a shown layer", () => {
    expect([...hiddenInFocus(page, enterFocus(page, ["price"])!)].sort()).toEqual(["footer", "inOther", "other", "title"]);
  });

  it("does not draw other top layers, and leaves the others their room", () => {
    const drawn = focusPage(page, enterFocus(page, ["card"])!).nodes;
    const at = (id: string) => drawn.find((item) => item.id.value === id)!;
    expect([at("other").visible, at("footer").visible, at("footer").opacity]).toEqual([false, true, 0]);
    expect(at("card")).toBe(page.nodes[1]);
    // The page itself is as it was.
    expect(page.nodes.every((item) => item.visible && item.opacity === undefined)).toBe(true);
  });

  it("shows a layer made later, and ends when the shown layers are gone", () => {
    const focus = enterFocus(page, ["title"])!;
    const later = pageOf(...page.nodes, node("new", "rect", "card"), node("newTop", "rect"));
    expect(hiddenInFocus(later, focus).has("new")).toBe(false);
    expect(hiddenInFocus(later, focus).has("newTop")).toBe(false);
    expect(focusStands(later, focus)).toBe(true);
    expect(focusStands(pageOf(node("screen", "frame")), focus)).toBe(false);
  });

  it("is not entered with nothing chosen or nothing else to hide", () => {
    expect(enterFocus(page, [])).toBeNull();
    expect(enterFocus(page, ["screen", "other"])).toBeNull();
  });
});

describe("kinds of a layer", () => {
  const picture = { surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image" as const, asset_ref: "a", status: "ok" as const } }] } };

  it("names every kind a layer counts as", () => {
    expect(kindsOfLayer(node("a", "rect"), false)).toEqual(["shape"]);
    expect(kindsOfLayer(node("a", "rect", null, picture), false)).toEqual(["picture", "shape"]);
    expect(kindsOfLayer(node("a", "image"), false)).toEqual(["picture"]);
    expect(kindsOfLayer(node("a", "frame"), true)).toEqual(["frame", "component"]);
    expect(kindsOfLayer(node("a", "instance"), false)).toEqual(["component"]);
    expect(kindsOfLayer(node("a", "rect", null, { surface: { curves: [{ id: "c" } as never] } }), false)).toEqual(["path"]);
  });
});
