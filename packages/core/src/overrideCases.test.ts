// 0.3.6: "own look on an instance" value keys, the same cases the Rust core reads.
import { describe, expect, it } from "vitest";
import type { FillLayer } from "./surface";
import cases from "./__fixtures__/override-cases.json";
import { DocumentStore, PINNED_FONT_ID, parseId, resolveInstance, nestedValues, type Document, type Node, type SavedStyle, type Token } from "./index";

const fill = (id: string, r: number, g: number, b: number, a = 255): FillLayer => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r, g, b, a } } });

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
    ...extra,
  };
}

function innerComponent(componentId: string, prefix: string, baseFill: [number, number, number]): Document["components"][number] {
  return {
    id: parseId(componentId), name: componentId, root_node_id: parseId(`${prefix}root`),
    nodes: [
      node(`${prefix}root`, "frame", null, { children: [parseId(`${prefix}box`), parseId(`${prefix}label`), parseId(`${prefix}pic`), parseId(`${prefix}styled`)] }),
      node(`${prefix}box`, "rect", `${prefix}root`, { surface: { fills: [fill("base", ...baseFill)], blur: { kind: "layer", radius: 1 } } }),
      node(`${prefix}label`, "text", `${prefix}root`),
      node(`${prefix}pic`, "image", `${prefix}root`, { asset_ref: "pic-0" }),
      node(`${prefix}styled`, "rect", `${prefix}root`, { style: "style-stroked" }),
    ],
    overrides_whitelist: [`${prefix}box.paint`, `${prefix}label.paint`, `${prefix}label.text.characters`, `${prefix}pic.paint`, `${prefix}styled.paint`],
  };
}

function cardComponent(id: string, innerId: string, baseFill: [number, number, number]): Document["components"][number] {
  const prefix = id === "card" ? "" : "alt-";
  return {
    id: parseId(id), name: id, root_node_id: parseId(`${prefix}root`),
    nodes: [
      node(`${prefix}root`, "frame", null, { children: [parseId(`${prefix}box`), parseId(`${prefix}label`), parseId(`${prefix}pic`), parseId(`${prefix}inner`), parseId(`${prefix}styled`), parseId(`${prefix}fxed`)] }),
      node(`${prefix}box`, "rect", `${prefix}root`, { surface: { fills: [fill("base", ...baseFill)], blur: { kind: "layer", radius: 2 } } }),
      node(`${prefix}label`, "text", `${prefix}root`),
      node(`${prefix}pic`, "image", `${prefix}root`, { asset_ref: "pic-0" }),
      node(`${prefix}inner`, "instance", `${prefix}root`, { component_ref: parseId(innerId) }),
      node(`${prefix}styled`, "rect", `${prefix}root`, { style: "style-stroked" }),
      node(`${prefix}fxed`, "rect", `${prefix}root`, { effect_style: "style-fx" }),
    ],
    overrides_whitelist: ["paint", `${prefix}box.paint`, `${prefix}label.paint`, `${prefix}label.text.characters`, `${prefix}pic.paint`, `${prefix}inner.paint`, `${prefix}styled.paint`, `${prefix}fxed.paint`],
    properties: [
      { name: "show", type: "boolean", default: true, target: `${prefix}box.visible` },
      { name: "innerChoice", type: "instance", id: "innerChoice", default: innerId, targets: [`${prefix}inner.component`] },
    ],
  };
}

const styles: SavedStyle[] = [
  { id: parseId("style-app"), name: "App", kind: "appearance", fills: [fill("sf", 9, 9, 9)], strokes: [], shadows: [{ id: "sh", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 128 } }], blur: { kind: "layer", radius: 3 } },
  { id: parseId("style-fx"), name: "Fx", kind: "effects", shadows: [{ id: "sh2", visible: true, kind: "outer", blur: 2, spread: 0, offset_x: 0, offset_y: 1, color: { r: 0, g: 0, b: 0, a: 64 } }], blur: { kind: "layer", radius: 5 } },
  { id: parseId("style-stroked"), name: "Stroked", kind: "appearance", fills: [fill("sf", 9, 9, 9)], strokes: [{ id: "edge", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 24, g: 27, b: 42, a: 255 } }], shadows: [{ id: "sh", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 128 } }], blur: { kind: "layer", radius: 3 } },
  { id: parseId("style-shadow-only"), name: "Shadow only", kind: "appearance", shadows: [{ id: "sh", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: { r: 0, g: 0, b: 0, a: 128 } }] },
];

function makeDocument(): Document {
  const tokens: Token[] = [{ id: parseId("tok-fill"), name: "Fill", kind: { kind: "color" }, value: "#aa0000", alias: null }];
  const instance = node("inst", "instance", null, { component_ref: parseId("card") });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId("inst")], nodes: [instance] }],
    },
    tokens,
    components: [innerComponent("comp-inner", "inner-", [10, 20, 30]), innerComponent("comp-inner-alt", "inner-alt-", [200, 201, 202]), cardComponent("card", "comp-inner", [1, 2, 3]), cardComponent("card-alt", "comp-inner-alt", [200, 201, 202])],
    styles,
  };
}

type Case = (typeof cases.cases)[number];
type Scenario = (typeof cases.scenarios)[number];

function apply(store: DocumentStore, operations: unknown[]) {
  return store.applyBatch({ expected_revision: store.getRevision(), operations: operations as never });
}

function setOverride(store: DocumentStore, key: string, value: unknown) {
  return apply(store, [{ kind: "SetOverride", instance_id: parseId("inst"), key, value }]);
}

function instanceNode(store: DocumentStore): Node {
  return store.getDocument().manifest.pages[0]!.nodes[0]!;
}

function resolvedNode(store: DocumentStore, layer: string): Node {
  const doc = store.getDocument();
  const resolved = resolveInstance(doc, instanceNode(store));
  return resolved.resolved_nodes.find((entry) => entry.template_node_id.value === layer || entry.template_node_id.value.endsWith(`-${layer}`))!.node;
}

function expectFound(found: Node, testCase: Case): void {
  if ("surface" in testCase && testCase.surface === null) expect(found.surface).toBeUndefined();
  if (testCase.surface && typeof testCase.surface === "object") {
    for (const [field, value] of Object.entries(testCase.surface)) {
      expect(found.surface?.[field as keyof NonNullable<Node["surface"]>]).toEqual(value === null ? undefined : value);
    }
  }
  if ("style" in testCase) expect(found.style).toBe(testCase.style ?? undefined);
  if ("effect_style" in testCase) expect(found.effect_style).toBe(testCase.effect_style ?? undefined);
  if (testCase.on_content === true) expect(found.surface?.on_content).toBe(true);
  if (testCase.on_content === false) expect(found.surface?.on_content).not.toBe(true);
  if ("asset_ref" in testCase) expect(found.asset_ref).toBe(testCase.asset_ref);
}

function innerTemplateOf(card: Document["components"][number]) {
  return card.nodes.find((n) => n.kind === "instance")!;
}

describe("override value keys (0.3.6)", () => {
  it.each(cases.cases as Case[])("$name", (testCase) => {
    const store = new DocumentStore({ document: makeDocument() });
    if (testCase.withoutWhitelist) {
      const doc = store.getDocument();
      const card = doc.components.find((c) => c.id.value === "card")!;
      card.overrides_whitelist = card.overrides_whitelist.filter((key) => key !== testCase.withoutWhitelist);
      const fresh = new DocumentStore({ document: doc });
      const result = setOverride(fresh, testCase.key, testCase.value);
      expect(result.ok).toBe(false);
      return;
    }
    const steps = ("steps" in testCase ? testCase.steps : [{ key: testCase.key, value: testCase.value }]) as Array<{ key: string; value: unknown }>;
    for (const step of steps) {
      const result = setOverride(store, step.key, step.value);
      if (!testCase.ok) expect(result.ok).toBe(false);
      else expect(result.ok).toBe(true);
    }
    if (!testCase.ok || !testCase.layer) return;
    if (testCase.expectOverrides) {
      for (const [key, value] of Object.entries(testCase.expectOverrides)) expect(instanceNode(store).overrides[key]).toEqual(value);
    }
    if (testCase.nested) {
      // Nested values draw through the inner component; check the stored value and its resolution there.
      const doc = store.getDocument();
      const card = doc.components.find((c) => c.id.value === "card")!;
      const innerTemplate = innerTemplateOf(card);
      const values = nestedValues(card, innerTemplate.id.value, undefined, instanceNode(store).overrides, resolveInstance(doc, instanceNode(store)).overridden_keys, doc.tokens, doc.components);
      const innerComponent = doc.components.find((c) => c.id.value === innerTemplate.component_ref!.value)!;
      const synthetic: Node = { ...innerTemplate, overrides: values, id: parseId("synthetic-inner"), component_ref: parseId(innerComponent.id.value) };
      const resolved = resolveInstance({ ...doc, components: doc.components }, synthetic);
      const found = resolved.resolved_nodes.find((entry) => entry.template_node_id.value === testCase.layer)!.node;
      expectFound(found, testCase);
      return;
    }
    expectFound(resolvedNode(store, testCase.layer), testCase);
  });

  it.each(cases.scenarios as Scenario[])("scenario: $name", (scenario) => {
    const store = new DocumentStore({ document: makeDocument() });
    switch (scenario.kind) {
      case "lock-new": {
        expect(apply(store, [{ kind: "UpdateComponent", id: parseId("card"), patch: { locked_overrides: scenario.locked } }]).ok).toBe(true);
        const result = setOverride(store, scenario.key, scenario.value);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe("OVERRIDE_LOCKED");
        expect(instanceNode(store).overrides[scenario.key]).toBeUndefined();
        break;
      }
      case "lock-existing": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(apply(store, [{ kind: "UpdateComponent", id: parseId("card"), patch: { locked_overrides: scenario.locked } }]).ok).toBe(true);
        expect(resolvedNode(store, "box").surface?.fills).toEqual(scenario.value);
        const refused = setOverride(store, scenario.key, []);
        expect(refused.ok).toBe(false);
        if (!refused.ok) expect(refused.error.code).toBe("OVERRIDE_LOCKED");
        expect(apply(store, [{ kind: "ResetOverride", instance_id: parseId("inst"), key: scenario.key }]).ok).toBe(true);
        expect(resolvedNode(store, "box").surface?.fills).toEqual([{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }]);
        break;
      }
      case "lock-property": {
        expect(apply(store, [{ kind: "UpdateComponent", id: parseId("card"), patch: { locked_overrides: scenario.locked } }]).ok).toBe(true);
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(resolvedNode(store, "box").visible).toBe(false);
        break;
      }
      case "reset": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(apply(store, [{ kind: "ResetOverride", instance_id: parseId("inst"), key: scenario.key }]).ok).toBe(true);
        expect(resolvedNode(store, "box").surface?.fills).toEqual([{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }]);
        break;
      }
      case "undo": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(store.undo().ok).toBe(true);
        expect(resolvedNode(store, "box").surface?.fills).toEqual([{ id: "base", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }]);
        break;
      }
      case "detach": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(apply(store, [{ kind: "DetachInstance", instance_id: parseId("inst") }]).ok).toBe(true);
        const root = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst")!;
        const box = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value.endsWith("__detached__box")) ?? root;
        expect(box.surface?.fills).toEqual(scenario.value);
        break;
      }
      case "swap": {
        // card-alt's layers have other ids, so the value goes with the swap, as any value would;
        // a new look value on the target's layer then takes in the same way.
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        const result = apply(store, [{ kind: "SwapInstance", instance_id: parseId("inst"), target_component_id: parseId("card-alt"), confirm: true }]);
        expect(result.ok).toBe(true);
        expect(instanceNode(store).overrides[scenario.key]).toBeUndefined();
        expect(setOverride(store, "alt-box.surface.fills", scenario.value).ok).toBe(true);
        expect(resolvedNode(store, "box").surface?.fills).toEqual(scenario.value);
        break;
      }
      case "lock-style": {
        expect(apply(store, [{ kind: "UpdateComponent", id: parseId("card"), patch: { locked_overrides: scenario.locked } }]).ok).toBe(true);
        const result = setOverride(store, scenario.key, scenario.value);
        if (scenario.expect === "refused") {
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.error.code).toBe("OVERRIDE_LOCKED");
        } else {
          expect(result.ok).toBe(true);
        }
        break;
      }
      case "lock-nested": {
        expect(apply(store, [{ kind: "UpdateComponent", id: parseId("comp-inner"), patch: { locked_overrides: scenario.locked } }]).ok).toBe(true);
        const result = setOverride(store, scenario.key, scenario.value);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.code).toBe("OVERRIDE_LOCKED");
        expect(instanceNode(store).overrides[scenario.key]).toBeUndefined();
        break;
      }
      case "style-changed": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(apply(store, [{ kind: "UpdateStyle", id: parseId("style-stroked"), patch: { strokes: [{ id: "edge", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 1, g: 2, b: 3, a: 255 } }] } }]).ok).toBe(true);
        const styled = resolvedNode(store, "styled");
        expect(styled.surface?.fills).toEqual(scenario.value);
        expect(styled.surface?.strokes?.[0]?.color).toEqual({ r: 1, g: 2, b: 3, a: 255 });
        expect(styled.style).toBeUndefined();
        break;
      }
      case "detach-styled": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(apply(store, [{ kind: "DetachInstance", instance_id: parseId("inst") }]).ok).toBe(true);
        const styled = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value.endsWith("__detached__styled"))!;
        expect(styled.style).toBeUndefined();
        expect(styled.surface?.fills).toEqual(scenario.value);
        expect(styled.surface?.strokes?.[0]?.id).toBe("edge");
        break;
      }
      case "swap-nested": {
        expect(setOverride(store, scenario.key, scenario.value).ok).toBe(true);
        expect(setOverride(store, "innerChoice", "comp-inner-alt").ok).toBe(true);
        // The chosen inner component's layer has another id, so the old value rests; the new key takes there.
        expect(setOverride(store, "inner/inner-alt-box.surface.fills", scenario.value).ok).toBe(true);
        const doc = store.getDocument();
        const card = doc.components.find((c) => c.id.value === "card")!;
        const innerTemplate = innerTemplateOf(card);
        const values = nestedValues(card, innerTemplate.id.value, "comp-inner-alt", instanceNode(store).overrides, resolveInstance(doc, instanceNode(store)).overridden_keys, doc.tokens, doc.components);
        expect(values["inner-alt-box.surface.fills"]).toEqual(scenario.value);
        break;
      }
    }
  });
});
