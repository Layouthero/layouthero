// V5-F10 (0.3.4): the two limits of a set, each refused with a plain sentence. Mirrors the test in `component_sets.rs`.
import { describe, expect, it } from "vitest";
import { MAX_SET_LAYERS, MAX_SET_MEMBERS, componentSetsIssue, parseId, type Component, type ComponentSet } from "./index";

/** `count` variants of `layers` layers each. The check reads no more of a layer than that it is there. */
function check(count: number, layers: number): string | null {
  const components = Array.from({ length: count }, (_, at) => ({ id: parseId(`v${at}`), name: "Variant", nodes: Array.from({ length: layers }, () => ({})) }));
  const values = Array.from({ length: Math.min(count, MAX_SET_MEMBERS) }, (_, at) => `Value ${at}`);
  const set: ComponentSet = {
    id: parseId("set"), name: "Set", axes: [{ name: "Kind", values }],
    members: components.map((component, at) => ({ component_id: component.id, values: [`Value ${at}`] })),
  };
  return componentSetsIssue([set], components as unknown as Component[]);
}

describe("the limits of a set", () => {
  it("takes 500 variants and 4,000 layers, and says which is past", () => {
    expect([MAX_SET_MEMBERS, MAX_SET_LAYERS]).toEqual([500, 4000]);
    expect(check(500, 8)).toBeNull();
    expect(check(501, 1)).toBe("set 'set' has more than 500 variants");
    expect(check(400, 11)).toBe("set 'set' has more than 4000 layers");
  });
});
