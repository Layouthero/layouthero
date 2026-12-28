import { describe, expect, it } from "vitest";
import { parseId, planInstanceMigration, planInstanceSwap, type Component, type Node } from "./index";
import { baseDoc, buttonTemplate, cardTemplate, linkTemplate, makeNode } from "./ds-components.fixture";

function instance(overrides: Partial<Node> = {}): Node {
  return makeNode("inst-1", "instance", null, {
    name: "Thing",
    paint: { kind: "none" },
    component_ref: parseId("comp-btn"),
    variant: { tone: "secondary", state: "default" },
    overrides: {},
    ...overrides,
  });
}

function plan(source: Component, target: Component, inst: Node) {
  const doc = baseDoc([source, target], [inst]);
  return planInstanceSwap(doc, inst, target.id);
}

function codes(planResult: ReturnType<typeof plan>) {
  if (!planResult.ok) throw new Error(planResult.error);
  return planResult.value.mismatches.map((m) => ({ field: m.field, code: m.code, params: m.params }));
}

describe("planInstanceSwap conflict codes", () => {
  it("codes a variant axis the target does not define", () => {
    const target = linkTemplate();
    target.variant_axes = target.variant_axes!.filter((a) => a.name === "tone");
    expect(codes(plan(buttonTemplate(), target, instance()))).toContainEqual({
      field: "variant.state",
      code: "variant_axis_missing",
      params: { axis: "state", target: "Link" },
    });
  });

  it("codes a variant value the target does not have", () => {
    const target = linkTemplate();
    target.variant_axes![0]!.values = ["primary"];
    expect(codes(plan(buttonTemplate(), target, instance()))).toContainEqual({
      field: "variant.tone",
      code: "variant_value_missing",
      params: { axis: "tone", value: "secondary", target: "Link" },
    });
  });

  it("codes a variant combination the target does not define", () => {
    const target = linkTemplate();
    target.variants = [{ combination: { tone: "primary", state: "default" }, properties: {} }];
    const inst = instance({ variant: { tone: "secondary", state: "disabled" } });
    expect(codes(plan(buttonTemplate(), target, inst))).toContainEqual({
      field: "variant",
      code: "variant_combination_undefined",
      params: { target: "Link" },
    });
  });

  it("codes an override the target does not support", () => {
    expect(codes(plan(buttonTemplate(), linkTemplate(), instance({ overrides: { showIcon: false } })))).toContainEqual({
      field: "override.showIcon",
      code: "override_unsupported",
      params: { field: "showIcon", target: "Link" },
    });
  });

  it("codes a value that does not fit a declared property", () => {
    expect(codes(plan(buttonTemplate(), linkTemplate(), instance({ overrides: { label: 42 } })))).toContainEqual({
      field: "override.label",
      code: "override_value_invalid",
      params: { field: "label", target: "Link" },
    });
  });

  it("codes a nested override the target cannot take", () => {
    expect(codes(plan(buttonTemplate(), linkTemplate(), instance({ overrides: { "card-btn-2/label": "x" } })))).toContainEqual({
      field: "override.card-btn-2/label",
      code: "override_nested_invalid",
      params: { field: "card-btn-2/label", target: "Link" },
    });
  });

  it("codes a whitelisted key that cannot be set on an instance", () => {
    const target = linkTemplate();
    target.overrides_whitelist = ["placement"];
    expect(codes(plan(buttonTemplate(), target, instance({ overrides: { placement: { kind: "absolute" } } })))).toContainEqual({
      field: "override.placement",
      code: "override_path_invalid",
      params: { field: "placement", target: "Link" },
    });
  });

  it("carries the code into planInstanceMigration conflicts", () => {
    const inst = instance({ overrides: { showIcon: false } });
    const doc = baseDoc([buttonTemplate(), linkTemplate()], [inst]);
    const result = planInstanceMigration(doc, {
      instance_ids: [parseId("inst-1")],
      target_component_id: parseId("comp-link"),
      field_map: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.instances[0]!.conflicts).toContainEqual(
      expect.objectContaining({ field: "override.showIcon", code: "override_unsupported" }),
    );
  });

  it("codes a set switch that cannot take the slot content", () => {
    const child = makeNode("slot-child", "text", "inst-card", {
      name: "Inside",
      text: { characters: "Inside", font_size: 14, font_id: "pinned" },
    });
    const cardInst = makeNode("inst-card", "instance", null, {
      name: "Card instance",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
      children: [parseId("slot-child")],
    });
    const doc = baseDoc([cardTemplate(), linkTemplate()], [cardInst, child]);
    doc.component_sets = [
      {
        id: parseId("card-link-set"),
        name: "Card or Link",
        axes: [{ name: "Kind", values: ["Card", "Link"] }],
        members: [
          { component_id: parseId("comp-card"), values: ["Card"] },
          { component_id: parseId("comp-link"), values: ["Link"] },
        ],
      },
    ];
    const result = planInstanceMigration(doc, {
      instance_ids: [parseId("inst-card")],
      target_component_id: parseId("comp-link"),
      field_map: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.instances[0]!.conflicts[0]).toMatchObject({
      field: "slot",
      code: "switch_slot_content",
      params: { target: "Link" },
    });
  });
});
