import { describe, expect, it } from "vitest";
import { parseId, type Node } from "@layouthero/core";
import { insideInstance } from "./insideInstance.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100],
  paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

describe("insideInstance", () => {
  it("is true only below an instance, through a frame in between", () => {
    const chip = node("chip", { kind: "instance" });
    const frame = node("frame", { parent_id: parseId("chip") });
    const inner = node("inner", { kind: "text", parent_id: parseId("frame") });
    const loose = node("loose", { kind: "text" });
    expect(insideInstance([chip, frame, inner], inner)).toBe(true);
    expect(insideInstance([chip, frame, inner], frame)).toBe(true);
    expect(insideInstance([chip, frame, inner], chip)).toBe(false);
    expect(insideInstance([loose], loose)).toBe(false);
    expect(insideInstance([inner], inner)).toBe(false);
  });
});
