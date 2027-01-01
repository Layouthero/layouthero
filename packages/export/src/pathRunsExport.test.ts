// V5-F07 "Edit any path": the HTML export draws the runs the editor made as the engine does: a run is closed, and
// filled, only where its ends meet. The cases are shared with both cores.
import { describe, expect, it } from "vitest";
import { parseId, type CubicCurve, type Node } from "@layouthero/core";
import cases from "../../core/src/__fixtures__/path-runs-cases.json";
import { networkSvg } from "./networkSvg";

const layer = (curves: CubicCurve[]): Node => ({
  id: parseId("p"), kind: "rect", name: "p", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 300, height: 120, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  surface: {
    curves,
    fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 0, b: 0, a: 255 } } }],
    strokes: [{ id: "k", visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }],
  },
});

describe("export of edited paths", () => {
  for (const row of [...cases.runs.map((item) => ({ ...item, result: item.curves })), ...cases.operations]) {
    it(row.name, () => {
      const { inner } = networkSvg(layer(row.result as CubicCurve[]), () => "");
      const paths = [...inner.matchAll(/<path d="([^"]*)" fill="([^"]*)"/g)].map((match) => ({ d: match[1]!, fill: match[2]! }));
      const line = paths.find((path) => path.fill === "none")!;
      const area = paths.find((path) => path.fill !== "none");
      const closed = row.expect.filter((run) => run.closed).length;
      expect(line.d.split("M").length - 1).toBe(row.expect.length);
      expect(line.d.split("Z").length - 1).toBe(closed);
      expect(area ? area.d.split("Z").length - 1 : 0).toBe(closed);
    });
  }
});
