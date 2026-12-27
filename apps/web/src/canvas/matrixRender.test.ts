// The matrix plan carries property values as the same overrides “Insert this” gives
// createInstanceCommand: keyed by propertyKey, and the core resolves them. The picture then
// shows what it says for a property with an id, with several targets, and for an instance swap.
import { parseId, PINNED_FONT_ID, type Component, type Node } from "@layouthero/core";
import { describe, expect, it } from "vitest";
import { planMatrixRender, MATRIX_RENDER_VARIANTS } from "./matrixRender.ts";
import { buttonComponent, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const variant = (id: string) => MATRIX_RENDER_VARIANTS.find((item) => item.id === id)!;

const overridesOf = (planned: ReturnType<typeof planMatrixRender>): Record<string, unknown> => {
  expect(planned.ok).toBe(true);
  return planned.ok ? planned.document.manifest.pages[0]!.nodes[0]!.overrides : {};
};

describe("planMatrixRender with property values", () => {
  const button = buttonComponent();
  const combination = { tone: "primary", state: "default" };
  const plan = (id: string, values?: Record<string, unknown>) =>
    planMatrixRender(makeDsDoc(), button, combination, variant(id), values);

  it("puts the chosen property values on the instance as overrides, keyed by the property", () => {
    expect(overridesOf(plan("light", { label: "Save", showIcon: false }))).toEqual({ label: "Save", showIcon: false });
  });

  it("lets a chosen property win over the long label", () => {
    expect(overridesOf(plan("long", { label: "Short" }))).toEqual({ label: "Short" });
  });

  it("keeps the long label when no property value is chosen", () => {
    expect(overridesOf(plan("long"))).toEqual({ label: "Potwierdź i wyślij formularz do zespołu" });
  });

  it("gives the long text to every text property, also where nothing else may be changed", () => {
    const two = { ...button, overrides_whitelist: [], properties: [...button.properties!, { id: "p-hint", name: "hint", type: "text" as const, default: "Hint", targets: ["btn-label.text.characters"] }] };
    expect(overridesOf(planMatrixRender(makeDsDoc(), two, combination, variant("long")))).toEqual({
      label: "Potwierdź i wyślij formularz do zespołu",
      "p-hint": "Potwierdź i wyślij formularz do zespołu",
    });
  });

  it("without a text property, uses the text an instance may change", () => {
    expect(overridesOf(planMatrixRender(makeDsDoc(), { ...button, properties: [] }, combination, variant("long")))).toEqual({
      "btn-label.text.characters": "Potwierdź i wyślij formularz do zespołu",
    });
  });

  it("still refuses a long variant for a component with no long label", () => {
    expect(planMatrixRender(makeDsDoc(), { ...button, overrides_whitelist: [], properties: button.properties!.filter((property) => property.type !== "text") }, combination, variant("long"))).toEqual({
      ok: false,
      reason: "no-long-label",
    });
  });
});

function twoTargetComponent(): Component {
  return {
    id: parseId("comp-caption"),
    name: "Caption",
    root_node_id: parseId("cap-root"),
    nodes: [
      makeNode("cap-root", "frame", null, { children: [parseId("cap-a"), parseId("cap-b")] }),
      makeNode("cap-a", "text", "cap-root", { name: "A", text: { characters: "One", font_size: 14, font_id: PINNED_FONT_ID } }),
      makeNode("cap-b", "text", "cap-root", { name: "B", text: { characters: "Two", font_size: 14, font_id: PINNED_FONT_ID } }),
    ] as Node[],
    overrides_whitelist: [],
    properties: [
      { id: "caption", name: "Caption", type: "text", default: "Hi", targets: ["cap-a.text.characters", "cap-b.text.characters"] },
    ],
  };
}

function swapComponent(): Component {
  return {
    id: parseId("comp-swap"),
    name: "Swapper",
    root_node_id: parseId("sw-root"),
    nodes: [
      makeNode("sw-root", "frame", null, { children: [parseId("sw-inner")] }),
      makeNode("sw-inner", "instance", "sw-root", { component_ref: parseId("other") }),
    ] as Node[],
    overrides_whitelist: [],
    properties: [
      { id: "icon", name: "Icon", type: "instance", default: "other", targets: ["sw-inner.component"] },
      { id: "show", name: "Show", type: "boolean", default: true, targets: ["sw-inner.visible"] },
      { id: "kind", name: "Kind", type: "select", default: "a", options: ["a", "b"], targets: ["sw-inner.visible"] },
    ],
  };
}

describe("planMatrixRender with properties.2 shapes", () => {
  it("keeps a property with an id and two targets, keyed by the id", () => {
    const planned = planMatrixRender(makeDsDoc(), twoTargetComponent(), {}, variant("light"), { caption: "Yo" });
    expect(overridesOf(planned)).toEqual({ caption: "Yo" });
  });

  it("keeps an instance swap, a boolean and a choice, keyed by their ids", () => {
    const planned = planMatrixRender(makeDsDoc(), swapComponent(), {}, variant("light"), { icon: "star", show: false, kind: "b" });
    expect(overridesOf(planned)).toEqual({ icon: "star", show: false, kind: "b" });
  });

  it("keeps a value over a variant's value: the variant and the override travel together", () => {
    const withVariant: Component = {
      ...twoTargetComponent(),
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [{ combination: { tone: "b" }, properties: { caption: "From variant" } }],
    };
    const planned = planMatrixRender(makeDsDoc(), withVariant, { tone: "b" }, variant("light"), { caption: "From playground" });
    expect(overridesOf(planned)).toEqual({ caption: "From playground" });
    expect(planned.ok && planned.document.manifest.pages[0]!.nodes[0]!.variant).toEqual({ tone: "b" });
  });
});
