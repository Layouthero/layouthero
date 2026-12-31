// A copy whose main layer is hidden is not shown, so nothing about its look or its use is asked of it.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { checkContrast, checkKeyboardPath, checkTargetSize, computeIncrementalFingerprints, defaultOptions, makeEvidence } from "./index";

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

const component = (over: Partial<Node>, extra: object = {}): Document["components"][number] => {
  const root = node("tpl", { element: { tag: "button" }, ...over });
  return { id: parseId("c"), name: "C", root_node_id: root.id, nodes: [root], overrides_whitelist: ["visible"], ...extra } as Document["components"][number];
};
const copy = (over: Partial<Node> = {}) => node("n", { kind: "instance", name: "", paint: { kind: "none" }, component_ref: parseId("c"), ...over });

describe("a copy whose main layer is hidden", () => {
  it("is judged while the main layer is shown", () => {
    expect(run(copy(), [component({})])).toEqual(["TARGET_TOO_SMALL", "KEYBOARD_PATH_MISSING"]);
  });

  it.each([
    ["hidden in the component", copy(), component({ visible: false })],
    ["hidden by a value of the copy", copy({ overrides: { visible: false } }), component({})],
  ])("is not judged when %s", (_, layer, main) => {
    expect(run(layer, [main])).toEqual(run(copy({ visible: false }), [component({})]));
    expect(run(layer, [main])).not.toContain("TARGET_TOO_SMALL");
  });

  it("counts as a change of the copy for the next audit", () => {
    const of = (main: Document["components"][number]) => computeIncrementalFingerprints({
      manifest: { pages: [{ id: parseId("p1"), nodes: [copy()], ordered_root_ids: [parseId("n")] }] }, tokens: [], components: [main],
    } as unknown as Document).nodes.n;
    expect(of(component({ visible: false }))).not.toBe(of(component({})));
  });
});
