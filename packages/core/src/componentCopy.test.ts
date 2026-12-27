// V5-F10 (0.3.4): "Add variant" copies a component under another id, with new ids for its layers.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, copyComponent, parseId, type Component, type Document, type Node } from "./index";

const layer = (id: string, kind: Node["kind"], name: string, parent: string | null, children: string[] = []): Node => ({
  id: parseId(id), kind, name, parent_id: parent === null ? null : parseId(parent), children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 80, height: 20, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...(kind === "text" ? { text: { characters: "Buy", font_id: "inter-regular-4.0", font_size: 14 } } : {}),
});

const button: Component = {
  id: parseId("button"),
  name: "Button/Dark",
  root_node_id: parseId("root"),
  nodes: [layer("root", "frame", "Button", null, ["label", "badge"]), layer("label", "text", "Label", "root"), layer("badge", "rect", "Badge", "root")],
  overrides_whitelist: ["label.text.characters", "paint"],
  properties: [
    { name: "Text", type: "text", default: "Buy", target: "label.text.characters" },
    { name: "Badge", type: "boolean", default: true, target: "badge.visible" },
  ],
  variant_axes: [{ name: "tone", values: ["plain", "loud"], default_value: "plain" }],
  variants: [{ combination: { tone: "loud" }, properties: { "badge.paint": { kind: "solid", r: 1, g: 2, b: 3, a: 255 } } }],
};

const document = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("project"), title: "Copy",
    created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", pages: [], active_branch: null, revision: 1,
  },
  tokens: [],
  components: [structuredClone(button)],
});

describe("a copy of a component", () => {
  const ids = () => {
    let at = 0;
    return () => parseId(`copy-${(at += 1)}`);
  };

  it("has new ids for its layers, and everything in it points at them", () => {
    const copied = copyComponent(document(), "button", parseId("button-2"), "Button/Light", ids())!;
    expect(copied.layerIds).toEqual({ root: "copy-1", label: "copy-2", badge: "copy-3" });
    const { component } = copied;
    expect([component.id.value, component.name, component.root_node_id.value]).toEqual(["button-2", "Button/Light", "copy-1"]);
    expect(component.nodes.map((node) => [node.id.value, node.name, node.parent_id?.value ?? null])).toEqual([
      ["copy-1", "Button", null],
      ["copy-2", "Label", "copy-1"],
      ["copy-3", "Badge", "copy-1"],
    ]);
    expect(component.overrides_whitelist).toEqual(["copy-2.text.characters", "paint"]);
    expect(component.properties!.map((property) => property.target)).toEqual(["copy-2.text.characters", "copy-3.visible"]);
    expect(Object.keys(component.variants![0]!.properties)).toEqual(["copy-3.paint"]);

    const store = new DocumentStore({ document: document() });
    const added = store.applyBatch({ expected_revision: 1, operations: [{ kind: "CreateComponent", component }] });
    expect(added.ok ? "" : added.error.message).toBe("");
  });

  it("leaves the component it copies as it was, and is null without one", () => {
    const from = document();
    copyComponent(from, "button", parseId("button-2"), "Button/Light", ids());
    expect(from).toEqual(document());
    expect(copyComponent(from, "nothing", parseId("button-2"), "x", ids())).toBeNull();
  });
});
