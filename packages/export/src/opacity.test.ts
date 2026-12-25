// `paint.opacity.1` in the code exports: CSS opacity on the element, which fades what is in it as one.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportTailwind } from "./index";

const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function doc(nodes: Node[], components: unknown[] = []): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-24T00:00:00.000Z", updated_at: "2026-12-24T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document));
}

/** The opacities written for each kind of code export, in the order of the file. */
const written = (document: Document) =>
  [exportHtml(document, { format: "html" }), exportHtml(document, { format: "react" }), exportTailwind(document)].map((out) =>
    [...new Set([...out.files.map((file) => file.content).join("\n").matchAll(/(?<![\w-])(?:opacity"?:\s*"?|opacity-\[|\[opacity:)([\d.]+)/g)].map((found) => found[1]))]);

describe("paint.opacity.1 in the export", () => {
  it("writes the opacity of a layer in HTML, React and Tailwind, and nothing without one", () => {
    for (const over of [{}, { opacity: 1 }]) expect(written(doc([node("root", null, ["a"]), node("a", "root", [], over)]))).toEqual([[], [], []]);
    const layers = [node("root", null, ["g", "z"]), node("g", "root", ["a"], { opacity: 0.5 }), node("a", "g", [], { opacity: 0.4 }), node("z", "root", [], { opacity: 0 })];
    expect(written(doc(layers))).toEqual([["0.5", "0.4", "0"], ["0.5", "0.4", "0"], ["0.5", "0.4", "0"]]);
  });

  it("an instance fades its component, and the two multiply", () => {
    const component = (root: number) => ({
      id: parseId("k"), name: "K", root_node_id: parseId("k0"),
      nodes: [node("k0", null, ["k1"], { opacity: root }), node("k1", "k0", [])], overrides_whitelist: [],
    });
    const layers = [node("root", null, ["i"]), node("i", "root", [], { kind: "instance", component_ref: parseId("k"), paint: { kind: "none" }, opacity: 0.5 })];
    expect(written(doc(layers, [component(0.3)]))).toEqual([["0.15"], ["0.15"], ["0.15"]]);
  });
});

describe("the blend mode of an instance in the export", () => {
  const component = {
    id: parseId("k"), name: "K", root_node_id: parseId("k0"),
    nodes: [node("k0", null, ["k1"]), node("k1", "k0", [])], overrides_whitelist: [],
  };
  const made = (surface: Node["surface"]) =>
    doc([node("root", null, ["i"]), node("i", "root", [], { kind: "instance", component_ref: parseId("k"), paint: { kind: "none" }, surface })], [component]);
  const written = (document: Document) =>
    [exportHtml(document, { format: "html" }), exportHtml(document, { format: "react" }), exportTailwind(document)].map((out) =>
      /mix-blend-mode|mixBlendMode|mix-blend-difference/.test(out.files.map((file) => file.content).join("\n")));

  it("mixes the picture of its component when the instance means it", () => {
    const blend = { mode: "difference" as const, isolated: true };
    expect(written(made({ on_content: true, blend }))).toEqual([true, true, true]);
    expect(written(made({ blend }))).toEqual([false, false, false]);
  });
});
