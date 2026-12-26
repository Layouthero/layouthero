// V5-F09: the curves of an icon are written on a grid, not in px, so the parts of the editor that read the
// curves of a path leave an icon alone.
import { describe, expect, it } from "vitest";
import { iconDrawingOf, iconLayer, lucideSet, parseId, type Document, type Node } from "@layouthero/core";
import { penTargetAt } from "./networkCommand";
import { isStraightLine } from "./penPath";
import { buildPixelPreviewDocument } from "./pixelPreview";
import { unsupportedSourceReason } from "./selectionSurface";

const set = lucideSet({
  set: "lucide", version: "1.96.0", license: "ISC", grid: 24, line: 2, tags: [], derived: { license: "ISC AND MIT", names: [] },
  icons: { minus: ["M5 12h14", []] },
});
const drawing = iconDrawingOf(set, "minus");
if (typeof drawing === "string") throw new Error(drawing);
const icon: Node = iconLayer({ drawing, x: 10, y: 10, size: 48, id: parseId("minus"), parent_id: null });
const document = {
  manifest: {
    format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
    pages: [{ id: parseId("pg"), name: "P", nodes: [icon], ordered_root_ids: [parseId("minus")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
} as unknown as Document;

describe("an icon is not a path to edit", () => {
  it("is not the straight line of the line tool, even when its curve has no bend", () => {
    const [curve] = icon.surface!.curves!;
    const straight = { ...icon.surface, path_open: true, curves: [{ ...curve!, c1: curve!.p0, c2: curve!.p1 }] };
    expect(isStraightLine({ ...straight, drawing_box: undefined })).toBe(true);
    expect(isStraightLine(straight)).toBe(false);
  });

  it("is not something the pen joins", () => {
    expect(penTargetAt(document.manifest.pages[0]!, null, { x: 20, y: 22 }, 8, 4)).toBeNull();
  });

  it("can be a boolean argument or a mask: its curves need not close", () => {
    expect(unsupportedSourceReason(icon)).toBeNull();
  });

  it("keeps its grid in a pixel preview, and a line width in px grows with it", () => {
    const scaled = (node: Node) => buildPixelPreviewDocument({ ...document, manifest: { ...document.manifest, pages: [{ ...document.manifest.pages[0]!, nodes: [node] }] } }, 2).manifest.pages[0]!.nodes[0]!;
    const plain = scaled(icon);
    expect(plain.geometry.width).toBe(96);
    expect(plain.surface!.curves).toEqual(icon.surface!.curves);
    expect(plain.surface!.drawing_box).toEqual(icon.surface!.drawing_box);
    const fixed = { ...icon, surface: { ...icon.surface, drawing_box: { ...icon.surface!.drawing_box!, line_fixed: true as const } } };
    expect(scaled(fixed).surface!.drawing_box!.line_width).toBe(4);
  });
});
