// D53: export area scale is no longer limited to 1x/2x.
import { describe, expect, it } from "vitest";
import { EXPORT_AREA_SCALES, FORMAT_VERSION, parseId, planExportAreaTargets, type Document, type ExportAreaScale } from "./index";

function doc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [],
          ordered_root_ids: [],
          export_areas: [{ id: parseId("area-1"), name: "Hero", rect: { x: 0, y: 0, width: 120, height: 80 } }],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as Document;
}

describe("export area scales", () => {
  it("offers 0.5x, 1x, 2x, 3x and 4x", () => {
    expect([...EXPORT_AREA_SCALES]).toEqual([0.5, 1, 2, 3, 4]);
  });

  it.each([
    [0.5, 60, 40],
    [1, 120, 80],
    [2, 240, 160],
    [3, 360, 240],
    [4, 480, 320],
  ] as Array<[ExportAreaScale, number, number]>)("plans 120x80 at %sx as %sx%s", (scale, width, height) => {
    const plan = planExportAreaTargets({ document: doc(), pageId: "page-1", scale });
    expect(plan.ok && plan.targets.map((t) => [t.width, t.height, t.scale])).toEqual([[width, height, scale]]);
  });

  it("still rejects a scale the pipeline does not support, naming the allowed ones", () => {
    for (const scale of [0, 1.5, 5, -1, Number.NaN]) {
      const plan = planExportAreaTargets({ document: doc(), pageId: "page-1", scale: scale as ExportAreaScale });
      expect(plan.ok).toBe(false);
      if (!plan.ok) expect(plan.message).toContain("4×");
    }
  });
});
