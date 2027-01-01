import { describe, expect, it } from "vitest";
import { withPlainNumbers } from "./plannedNumbers.ts";

const long = (value: number) => Math.fround(value);

describe("withPlainNumbers", () => {
  it("gives places and curves three decimals", () => {
    const plan = withPlainNumbers({
      ok: true,
      operations: [
        {
          kind: "UpdateNode",
          id: { value: "a" },
          patch: {
            geometry: { x: long(30.798004), y: long(315.776001), width: 140, height: long(139.201996), rotation: long(12.3456) },
            surface: {
              curves: [{ id: "c1", p0: { x: long(63.843998), y: -0.0001 }, c1: { x: 1, y: 2 }, c2: { x: 1, y: 2 }, p1: { x: 1, y: long(0.1) } }],
              path_box: { width: 140, height: long(139.201996) },
              fills: [{ id: "f", opacity: long(0.3), paint: { kind: "gradient", gradient: { kind: "linear", x0: 0.33333, stops: [] } } }],
            },
          },
        },
        { kind: "CreateNode", node: { id: { value: "b" }, geometry: { x: long(0.7), y: 0, width: 1, height: 1, rotation: 0 }, placement: { x: { kind: "start", offset: long(4.4) } } } },
        { kind: "DeleteNode", id: { value: "c" } },
      ],
    });
    const [update, create, remove] = plan.operations as unknown as [
      { patch: { geometry: object; surface: { curves: object[]; path_box: object; fills: object[] } } },
      { node: { geometry: object; placement: object } },
      object,
    ];
    expect(update.patch.geometry).toEqual({ x: 30.798, y: 315.776, width: 140, height: 139.202, rotation: long(12.3456) });
    expect(update.patch.surface.curves).toEqual([{ id: "c1", p0: { x: 63.844, y: 0 }, c1: { x: 1, y: 2 }, c2: { x: 1, y: 2 }, p1: { x: 1, y: 0.1 } }]);
    expect(update.patch.surface.path_box).toEqual({ width: 140, height: 139.202 });
    // A place in a gradient is a part of the box: three decimals would move it by a pixel.
    expect(update.patch.surface.fills).toEqual([{ id: "f", opacity: long(0.3), paint: { kind: "gradient", gradient: { kind: "linear", x0: 0.33333, stops: [] } } }]);
    expect(create.node.geometry).toEqual({ x: 0.7, y: 0, width: 1, height: 1, rotation: 0 });
    expect(create.node.placement).toEqual({ x: { kind: "start", offset: 4.4 } });
    expect(remove).toEqual({ kind: "DeleteNode", id: { value: "c" } });
  });

  it("leaves a refusal as it is", () => {
    const refusal: { ok: boolean; code: string; operations?: unknown[] } = { ok: false, code: "no-geometry" };
    expect(withPlainNumbers(refusal)).toBe(refusal);
  });
});
