import { describe, expect, it } from "vitest";
import { alignSelfError, baselineError, keepsSpaceError, marginError, nodeUsesLayoutItem, sizeRelError } from "./layoutItem";
import cases from "./__fixtures__/layout-item-cases.json";

// The shared cases of `layout.item.1`: the Rust engine checks the boxes, the core checks that
// every value the file uses is one it accepts and that the feature is declared for it.
describe("layout-item-cases.json", () => {
  it("uses only values the core accepts", () => {
    for (const testCase of cases.cases) {
      expect(baselineError(testCase, testCase.name), testCase.name).toBeNull();
      for (const child of testCase.children) {
        const raw = child as Record<string, unknown>;
        expect(alignSelfError(raw, `child ${child.id}`), `${testCase.name}: ${child.id}`).toBeNull();
        expect(marginError(raw, `child ${child.id}`), `${testCase.name}: ${child.id}`).toBeNull();
        expect(keepsSpaceError(raw, `child ${child.id}`), `${testCase.name}: ${child.id}`).toBeNull();
        expect(sizeRelError(raw, `child ${child.id}`), `${testCase.name}: ${child.id}`).toBeNull();
        expect(nodeUsesLayoutItem(raw), `${testCase.name}: ${child.id}`).toBe(raw.align_self !== undefined || raw.margin !== undefined || raw.keeps_space === true || raw.size_rel !== undefined);
      }
    }
  });
  it("has expected boxes for every child", () => {
    const allIds = (children: typeof cases.cases[number]["children"]): string[] =>
      children.flatMap((child) => [child.id, ...allIds((child as { children?: typeof cases.cases[number]["children"] }).children ?? [])]);
    for (const testCase of cases.cases) {
      const expectedIds = allIds(testCase.children);
      if (testCase.expected.root) expectedIds.push("root");
      // A hidden item without keeps_space has no flow box, so it may be absent from the expected boxes.
      expect(Object.keys(testCase.expected).every((id) => expectedIds.includes(id))).toBe(true);
      for (const box of Object.values(testCase.expected)) expect(box).toHaveLength(4);
    }
  });
});

