// The checks take a layer for a control by its tag too (`export.elements.1`), and a tag that is no control
// takes the role's place.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { checkContrast, checkKeyboardPath, checkTargetSize, defaultOptions, makeEvidence } from "./index";

const node = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...over,
});

function run(layer: Node, components: Document["components"] = []) {
  const document = {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes: [layer], ordered_root_ids: [layer.id] }], active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
  const evidence = makeEvidence({ revision: 1, document });
  return [
    ...checkTargetSize(document, evidence),
    ...checkContrast(document, defaultOptions(), evidence),
    ...checkKeyboardPath(document, { ...evidence }),
  ].map((issue) => issue.ruleId);
}

describe("export.elements.1 in the checks", () => {
  it.each(["button", "a"] as const)("judges a layer tagged %s as a control", (tag) => {
    expect(run(node("n", { element: { tag }, name: "" }))).toEqual(["TARGET_TOO_SMALL", "CONTRAST_LOW", "KEYBOARD_PATH_MISSING"]);
  });

  it("does not judge a layer as a control when its tag is something else", () => {
    expect(run(node("n", { element: { tag: "nav" }, semantic_role: "button", name: "" }))).toEqual([]);
  });
});

describe("export.elements.1 on an instance", () => {
  it.each(["button", "a"] as const)("judges an instance of a component tagged %s as a control", (tag) => {
    const root = node("tpl", { element: { tag } });
    const instance = node("n", { kind: "instance", name: "", paint: { kind: "none" }, component_ref: parseId("c") });
    const component = { id: parseId("c"), name: "C", root_node_id: root.id, nodes: [root], overrides_whitelist: [] };
    expect(run(instance, [component])).toEqual(["TARGET_TOO_SMALL", "KEYBOARD_PATH_MISSING"]);
  });
});

describe("export.reading.1 in the checks", () => {
  // A control with a label for screen readers has a name, though it shows no words.
  it.each([{ label: "Close" }, { alt: "Close" }])("takes %o for the name of a control", (accessibility) => {
    expect(run(node("n", { element: { tag: "button" }, name: "", accessibility }))).toEqual(["TARGET_TOO_SMALL", "CONTRAST_LOW"]);
  });
});
