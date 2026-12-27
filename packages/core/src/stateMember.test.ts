// V5-F06 (0.3.8): which member of a set a control draws for its flags. Mirrors the Rust tests in
// `component_sets.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, stateMember, variantSwitch, type ComponentSet } from "./index";

const set: ComponentSet = {
  id: parseId("buttons"),
  name: "Button",
  axes: [
    { name: "State", values: ["Default", "Hover", "Focus", "Down", "Off"], states: { hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" } },
    { name: "Size", values: ["Small", "Large"] },
  ],
  members: [
    { component_id: parseId("default-small"), values: ["Default", "Small"] },
    { component_id: parseId("default-large"), values: ["Default", "Large"] },
    { component_id: parseId("hover-small"), values: ["Hover", "Small"] },
    { component_id: parseId("hover-large"), values: ["Hover", "Large"] },
    { component_id: parseId("focus-small"), values: ["Focus", "Small"] },
    { component_id: parseId("focus-large"), values: ["Focus", "Large"] },
    { component_id: parseId("down-small"), values: ["Down", "Small"] },
    { component_id: parseId("down-large"), values: ["Down", "Large"] },
    { component_id: parseId("off-small"), values: ["Off", "Small"] },
    { component_id: parseId("off-large"), values: ["Off", "Large"] },
  ],
};

const flags = (disabled: boolean, pressed: boolean, focused: boolean, hovered: boolean) => ({ disabled, pressed, focused, hovered });
const picked = (current: readonly string[], ...f: [boolean, boolean, boolean, boolean]) =>
  stateMember(set, current, flags(...f))?.component_id.value;

describe("stateMember", () => {
  it("orders all 16 combinations: disabled, pressed, focus, hover, rest", () => {
    const expected: Record<string, string> = {
      "false,false,false,false": "default-small",
      "false,false,false,true": "hover-small",
      "false,false,true,false": "focus-small",
      "false,false,true,true": "focus-small",
      "false,true,false,false": "down-small",
      "false,true,false,true": "down-small",
      "false,true,true,false": "down-small",
      "false,true,true,true": "down-small",
      "true,false,false,false": "off-small",
      "true,false,false,true": "off-small",
      "true,false,true,false": "off-small",
      "true,false,true,true": "off-small",
      "true,true,false,false": "off-small",
      "true,true,false,true": "off-small",
      "true,true,true,false": "off-small",
      "true,true,true,true": "off-small",
    };
    for (const [key, want] of Object.entries(expected)) {
      expect(picked(["Default", "Small"], ...(key.split(",").map((item) => item === "true") as [boolean, boolean, boolean, boolean])), key).toBe(want);
    }
  });

  it("keeps the other axes as they are", () => {
    expect(picked(["Default", "Large"], false, false, false, true)).toBe("hover-large");
    expect(picked(["Default", "Large"], true, false, false, false)).toBe("off-large");
  });

  it("keeps the rest member when a combination does not exist", () => {
    const smallOnly: ComponentSet = {
      ...set,
      members: set.members.filter((member) => !(member.values[0] === "Hover" && member.values[1] === "Large")),
    };
    expect(stateMember(smallOnly, ["Default", "Large"], flags(false, false, false, true))?.component_id.value).toBe("default-large");
    expect(stateMember(smallOnly, ["Default", "Small"], flags(false, false, false, true))?.component_id.value).toBe("hover-small");
  });

  it("keeps the member the instance stands on when no flag has a look, but disabled wins over the pointer", () => {
    expect(picked(["Off", "Small"], false, false, false, true)).toBe("hover-small");
    expect(picked(["Hover", "Small"], false, false, false, false)).toBe("hover-small");
    expect(picked(["Hover", "Small"], false, true, false, false)).toBe("down-small");
    expect(picked(["Hover", "Small"], true, false, false, false)).toBe("off-small");
  });

  it("falls through a flag without a look to the next flag", () => {
    const noPressed: ComponentSet = {
      ...set,
      axes: [{ ...set.axes[0]!, states: { hover: "Hover", focus: "Focus", disabled: "Off" } }, set.axes[1]!],
    };
    const pick = (current: readonly string[], ...f: [boolean, boolean, boolean, boolean]) =>
      stateMember(noPressed, current, flags(...f))?.component_id.value;
    // Pressed has no look: hover and focus are not hidden under the finger.
    expect(pick(["Default", "Small"], false, true, false, true)).toBe("hover-small");
    expect(pick(["Default", "Small"], false, true, true, false)).toBe("focus-small");
    expect(pick(["Default", "Small"], false, true, false, false)).toBe("default-small");
  });

  it("falls through a look this size does not have", () => {
    const noFocusLarge: ComponentSet = {
      ...set,
      members: set.members.filter((member) => !(member.values[0] === "Focus" && member.values[1] === "Large")),
    };
    expect(stateMember(noFocusLarge, ["Default", "Large"], flags(false, false, true, true))?.component_id.value).toBe("hover-large");
    const noDownLarge: ComponentSet = {
      ...set,
      members: set.members.filter((member) => !(member.values[0] === "Down" && member.values[1] === "Large")),
    };
    expect(stateMember(noDownLarge, ["Default", "Large"], flags(false, true, false, true))?.component_id.value).toBe("hover-large");
  });

  it("disabled without a look draws the standing member, never pressed, focus or hover", () => {
    const noDisabled: ComponentSet = {
      ...set,
      axes: [{ ...set.axes[0]!, states: { hover: "Hover", focus: "Focus", pressed: "Down" } }, set.axes[1]!],
    };
    expect(stateMember(noDisabled, ["Default", "Small"], flags(true, true, true, true))?.component_id.value).toBe("default-small");
    expect(stateMember(noDisabled, ["Hover", "Small"], flags(true, false, false, true))?.component_id.value).toBe("hover-small");
  });

  it("is the identity for a set without states", () => {
    const plain: ComponentSet = { ...set, axes: set.axes.map((axis) => ({ name: axis.name, values: axis.values })) };
    expect(stateMember(plain, ["Default", "Large"], flags(true, true, true, true))?.component_id.value).toBe("default-large");
  });

  it("carries the instance's values to the state member by the carry rule", () => {
    const raw = JSON.parse(readFileSync(new URL("./__fixtures__/v41-component-sets/states.json", import.meta.url), "utf8")) as Record<string, unknown>;
    const components = raw.components as Array<Record<string, unknown>>;
    const ps = structuredClone(components.find((component) => component.id === "ps")!) as Record<string, unknown>;
    ps.id = "ph";
    ps.root_node_id = "ph-root";
    const renamed = (id: unknown) => (typeof id === "string" && id.startsWith("ps-") ? id.replace(/^ps-/, "ph-") : id);
    ps.nodes = (ps.nodes as Array<Record<string, unknown>>).map((node) => ({
      ...node,
      id: renamed(node.id),
      children: (node.children as unknown[]).map(renamed),
      parent_id: renamed(node.parent_id),
    }));
    ps.properties = (ps.properties as Array<Record<string, unknown>>).map((property) => ({
      ...property,
      targets: ((property.targets as string[]) ?? [property.target as string]).map((target) => target.replace(/^ps-/, "ph-")),
    }));
    components.push(ps);
    const set = (raw.component_sets as Array<Record<string, unknown>>)[0]!;
    (set.members as Array<Record<string, unknown>>).push({ component_id: "ph", values: ["Hover", "Small"] });
    const doc = parseDocumentJson(JSON.stringify(raw));
    if (!doc.ok) throw doc.error;
    const store = new DocumentStore({ document: doc.value });
    const instance = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "first")!;
    const setOfFirst = store.getDocument().component_sets!.find((item) => item.id.value === "buttons")!;
    const hovered = stateMember(setOfFirst, ["Primary", "Small"], flags(false, false, false, true));
    expect(hovered?.component_id.value).toBe("ph");
    const switched = variantSwitch(store.getDocument(), instance, setOfFirst, store.getDocument().components.find((item) => item.id.value === "ph")!);
    expect(switched.ok).toBe(true);
    if (switched.ok) expect(switched.value.overrides).toEqual({ caption: "Buy now" });
  });
});
