import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, sanitizeSvg, svgToLayers, validateStrict, type Document, type Node } from "./index";
import { svgPathCurves } from "./svgLayers";

const NAMES = { root: "logo", group: "Group", rect: "Rectangle", ellipse: "Ellipse", path: "Path" };
const convert = (body: string, attributes = 'width="200" height="100"') => {
  const clean = sanitizeSvg(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${body}</svg>`);
  let n = 0;
  return svgToLayers(clean.svg, NAMES, () => parseId(`n${(n += 1)}`));
};
const nodes = (body: string, attributes?: string): Node[] => {
  const result = convert(body, attributes);
  if (!result.ok) throw new Error(`${result.reason}: ${result.detail}`);
  return result.nodes;
};
const reason = (body: string, attributes?: string) => {
  const result = convert(body, attributes);
  return result.ok ? "layers" : result.reason;
};
const box = ({ geometry: { x, y, width, height } }: Node) => [x, y, width, height];

describe("a simple SVG as layers", () => {
  it("makes a frame with the group, the rectangle and the circle of the file", () => {
    const [frame, group, rect, circle, ...rest] = nodes('<title>x</title><g id="Logo" transform="translate(10 5)"><rect id="Base" width="100" height="80" rx="8" fill="#f00"/><circle cx="140" cy="40" r="30" fill="blue" stroke="#0008" stroke-width="2"/></g>');
    expect(rest).toEqual([]);
    expect(frame).toMatchObject({ kind: "frame", name: "logo", geometry: { width: 200, height: 100 }, paint: { kind: "none" } });
    expect(group).toMatchObject({ kind: "group", name: "Logo", parent_id: frame!.id });
    expect(box(group!)).toEqual([10, 5, 170, 80]);
    expect(rect).toMatchObject({ kind: "rect", name: "Base", parent_id: group!.id, paint: { r: 255, g: 0, b: 0, a: 255 }, surface: { corners: { radii: [8, 8, 8, 8] } } });
    expect(circle).toMatchObject({ kind: "ellipse", name: "Ellipse", paint: { r: 0, g: 0, b: 255, a: 255 }, surface: { strokes: [{ thickness: 2, align: "center", color: { r: 0, g: 0, b: 0, a: 136 } }] } });
    expect(box(circle!)).toEqual([110, 10, 60, 60]);
  });

  it("follows the viewBox, its place and the styles of the elements around", () => {
    const [frame, line] = nodes('<path d="M4 4h16"/>', 'width="48" height="96" viewBox="0 0 24 24" fill="none" stroke="currentColor" color="#123456" stroke-width="2" stroke-linecap="round"');
    expect(box(frame!)).toEqual([0, 0, 48, 96]);
    expect(box(line!)).toEqual([8, 32, 32, 1]);
    expect(line!.surface).toMatchObject({ path_open: true, strokes: [{ thickness: 4, cap: "round", color: { r: 18, g: 52, b: 86, a: 255 } }] });
    expect(box(nodes('<rect width="10" height="10"/>', 'width="40" height="10" viewBox="0 0 10 10" preserveAspectRatio="none"')[1]!)).toEqual([0, 0, 40, 10]);
  });

  it("reads path data in every notation", () => {
    const path = (d: string) => nodes(`<path d="${d}"/>`)[1]!;
    expect(box(path("M10,10L50 10 50 40H10z"))).toEqual([10, 10, 40, 30]);
    expect(box(path("m10 10 40 0 0 30h-40V10Z"))).toEqual([10, 10, 40, 30]);
    expect(box(path("M.5.5L10.5.5 10.5 10.5z"))).toEqual([0.5, 0.5, 10, 10]);
    // Arc flags may stand without separators.
    expect(box(path("M10 30a20 20 0 0140 0z"))).toEqual([10, 10, 40, 20]);
    expect(path("M0 0C0 10 10 10 10 0S20-10 20 0z").surface!.curves!.slice(0, 2)).toMatchObject([{ p1: { x: 10 } }, { p1: { x: 20 } }]);
    expect(path("M0 0Q10 20 20 0T40 0z").surface!.curves).toHaveLength(3);
    expect(reason('<path d="L10 10"/>')).toBe("other");
    expect(reason('<path d="M0 0L5"/>')).toBe("other");
  });

  it("says why any other file stays a picture", () => {
    expect(reason("<text>Hi</text>")).toBe("text");
    expect(reason('<defs><style>rect{fill:red}</style></defs><rect width="9" height="9"/>')).toBe("styles");
    expect(reason('<defs><linearGradient id="g"/></defs><rect width="9" height="9" fill="url(#g)"/>')).toBe("paint");
    expect(reason('<g opacity=".5"><rect width="9" height="9"/><rect x="5" width="9" height="9"/></g>')).toBe("effects");
    expect(reason('<rect width="9" height="9" style="mix-blend-mode:multiply"/>')).toBe("effects");
    expect(reason('<path d="M0 0H90V90H0ZM20 20H50V50H20Z"/>')).toBe("holes");
    expect(reason('<path fill-rule="evenodd" d="M0 0H90V90H0Z"/>')).toBe("holes");
    expect(reason('<rect width="9" height="9" stroke="red" transform="scale(2 1)"/>')).toBe("stroke");
    expect(reason('<rect width="9" height="9"><animate attributeName="x" to="5"/></rect>')).toBe("motion");
    expect(reason('<symbol id="a"><rect width="9" height="9"/></symbol><use href="#a"/>')).toBe("other");
    expect(reason('<rect width="9" height="9"/>'.repeat(501))).toBe("many");
    expect(reason('<rect width="0" height="9"/>')).toBe("empty");
  });

  it("goes into a document as one step and stays valid", () => {
    const document = {
      manifest: { format_version: 1, document_id: parseId("doc-svg"), project_id: parseId("proj-svg"), title: "T", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z", pages: [{ id: parseId("p1"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1 },
      tokens: [], components: [],
    } as unknown as Document;
    const store = new DocumentStore({ document });
    const made = nodes('<g><path d="M0 0L30 0 30 30" fill="lime" stroke="#000"/><path d="M50 50h10v10z M80 50h10v10z"/></g>');
    const applied = store.applyBatch({ expected_revision: 1, operations: made.map((node) => ({ kind: "CreateNode", node, page_id: parseId("p1") })) });
    expect(applied.ok).toBe(true);
    const page = store.getDocument().manifest.pages[0]!;
    expect(page.ordered_root_ids).toHaveLength(1);
    // The fill of the open line, its stroke, and one layer for the two triangles.
    expect(page.nodes.map((node) => [node.name, node.children.length])).toEqual([["logo", 1], ["Group", 3], ["Path", 0], ["Path", 0], ["Path", 0]]);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toEqual([]);
  });
});

describe("a closed path whose sides add up to its start", () => {
  it("gets no curve of no length, which would be a second point on one corner", () => {
    // 0.1 + 0.2 - 0.2 is not 0.1 as a number.
    const [path] = svgPathCurves("M0.1 0.1h0.2v0.2h-0.2v-0.2z");
    expect(path!.closed).toBe(true);
    expect(path!.curves).toHaveLength(4);
  });
});
