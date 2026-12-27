// A browser cannot scroll left of or above the start of a page, so a page whose layers stand there on the canvas
// begins at the leftmost and topmost of them.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportFittedWebsite, exportHtml, exportNodeCss, exportReact, exportReactProject, exportTailwind, exportedPageSize } from "./index";

type Box = [x: number, y: number, width: number, height: number];
type Layer = Omit<Partial<Node>, "id"> & { id: string; box: Box; rotation?: number; inside?: Layer[] };

/** A document of pages, each a list of its root frames. */
function documentWith(...pages: Layer[][]): Document {
  const nodesOf = (layer: Layer, parent: string | null): Node[] => {
    const { id, box: [x, y, width, height], rotation = 0, inside = [], ...over } = layer;
    const node = {
      id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null,
      children: inside.map((child) => parseId(child.id)), visible: true, locked: false,
      geometry: { x, y, width, height, rotation }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [100_000, 100_000], paint: { kind: "solid", r: 200, g: 200, b: 200, a: 255 },
      asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
    } as unknown as Node;
    return [node, ...inside.flatMap((child) => nodesOf(child, id))];
  };
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: pages.map((roots, index) => ({
        id: parseId(`pg${index}`), name: `Page ${index + 1}`, ordered_root_ids: roots.map((root) => parseId(root.id)),
        nodes: roots.flatMap((root) => nodesOf(root, null)),
      })),
      breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const at = (document: Document, id: string) => {
  const declarations = exportNodeCss(document, { format: "html" }).get(id)!.declarations;
  return ["left", "top"].map((property) => declarations.find((line) => line.property === property)?.value);
};
const sizeOf = (document: Document) => document.manifest.pages.map((page) => exportedPageSize(page));

/** Everything the exports write for a document, but for the time they did. */
const written = (document: Document) =>
  JSON.parse(
    JSON.stringify(
      [
        exportHtml(document, { format: "html" }),
        exportReact(document, { format: "react" }),
        exportReactProject(document, {}),
        exportTailwind(document, {}),
        [...exportNodeCss(document, { format: "html" })],
        exportFittedWebsite(document, { format: "html" }),
      ],
      (key, value) => (key === "generatedAt" ? undefined : value),
    ),
  ) as unknown;

const narrowed = { width_overrides: [{ range_ids: [parseId("narrow")], set: { size: { height: 40 } } }] };
/** A frame that fills the width, with a layer of its own that a narrow window changes, at a place on the canvas. */
const drawnAt = (x: number, y: number) =>
  documentWith([{ id: "a", box: [x, y, 630, 520], size_mode: ["fill", "fixed"], inside: [{ id: "c", box: [-20, -10, 100, 80], ...narrowed }] }]);

describe("a page with layers left of or above the canvas corner", () => {
  it("is exported as the same page drawn at the corner, in every format", () => {
    expect(written(drawnAt(-162, -129))).toEqual(written(drawnAt(0, 0)));
    expect(sizeOf(drawnAt(-162, -129))).toEqual([{ width: 630, height: 520 }]);
  });

  it("leaves what stands inside a frame where the frame has it", () => {
    expect(at(drawnAt(-162, -129), "c")).toEqual(["-20px", "-10px"]);
  });

  it("moves every layer of the page by the same amount and measures from there", () => {
    const document = documentWith([{ id: "a", box: [-100, 50, 200, 100] }, { id: "b", box: [300, -40, 200, 100] }]);
    expect(at(document, "a")).toEqual(["0px", "90px"]);
    expect(at(document, "b")).toEqual(["400px", "0px"]);
    expect(sizeOf(document)).toEqual([{ width: 600, height: 190 }]);
  });

  it("does not reach on to the corner when all its layers stand before it", () => {
    expect(sizeOf(documentWith([{ id: "a", box: [-500, -400, 300, 200] }]))).toEqual([{ width: 300, height: 200 }]);
  });

  it("begins at the turned box of a turned layer", () => {
    // Turned a quarter, 100 x 200 at -20 reaches from -70 to 130 across, and from 50 down.
    const wider = documentWith([{ id: "a", box: [-20, 0, 100, 200], rotation: 90 }]);
    expect(at(wider, "a")).toEqual(["50px", "0px"]);
    expect(sizeOf(wider)).toEqual([{ width: 150, height: 200 }]);
    // Here the turned box reaches above the corner, but not left of it.
    const taller = documentWith([{ id: "a", box: [-10, 10, 200, 100], rotation: 90 }]);
    expect(at(taller, "a")).toEqual(["-10px", "50px"]);
  });

  it("counts a layer that only a range of widths shows, and no other hidden layer", () => {
    const seen = { id: "a", box: [0, 0, 200, 100] as Box };
    const hidden = { id: "h", box: [-300, -200, 50, 50] as Box, visible: false };
    expect(at(documentWith([seen, hidden]), "a")).toEqual(["0px", "0px"]);
    const shown = { ...hidden, width_overrides: [{ range_ids: [parseId("narrow")], set: { visible: true } }] };
    expect(at(documentWith([seen, shown]), "a")).toEqual(["300px", "200px"]);
  });

  it("moves each page of a document by its own layers only", () => {
    const document = documentWith([{ id: "a", box: [-10, 0, 100, 100] }], [{ id: "b", box: [5, 7, 100, 100] }]);
    expect([at(document, "a"), at(document, "b")]).toEqual([["0px", "0px"], ["5px", "7px"]]);
    expect(sizeOf(document)).toEqual([{ width: 100, height: 100 }, { width: 105, height: 107 }]);
    const sheets = exportHtml(document, { format: "html" }).files.filter((file) => file.path.endsWith(".css"));
    expect(sheets.map((file) => /\.lh-document \{[^}]*?width: (\d+px); height: (\d+px)/.exec(String(file.content))?.slice(1))).toEqual([["100px", "100px"], ["105px", "107px"]]);
  });

  it("changes nothing on a page without such a layer", () => {
    const document = documentWith([{ id: "a", box: [10, 20, 200, 100] }, { id: "b", box: [300, 0, 50, 50], rotation: 45 }]);
    expect([at(document, "a"), at(document, "b")]).toEqual([["10px", "20px"], ["300px", "0px"]]);
    expect(sizeOf(document)).toEqual([{ width: 350, height: 120 }]);
  });
});

describe("what a layer of the page paints outside itself at the top and left", () => {
  const stroke = (align: "inner" | "center" | "outer", more: object = {}) => ({ id: "s", visible: true, thickness: 8, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, ...more });
  const shadow = (more: object = {}) => ({ id: "h", visible: true, kind: "outer", blur: 10, spread: 2, offset_x: 0, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 80 }, ...more });
  const loose = (surface: object, x = 0, y = 0, rotation = 0) => documentWith([{ id: "a", kind: "rect", box: [x, y, 200, 100], rotation, surface } as Layer]);
  const pageRule = (document: Document) => exportHtml(document, { format: "html" }).files.find((file) => file.path.endsWith(".css"))!.content.match(/^\.lh-document \{[^}]*\}/m)![0];
  const room = (document: Document) => pageRule(document).match(/margin: [^;]*;/)?.[0] ?? "";

  it("has its room on the exported page, so that it is not cut off", () => {
    expect(room(loose({ strokes: [stroke("center")] }))).toBe("margin: 4px 0 0 4px;");
    expect(room(loose({ strokes: [stroke("outer")] }))).toBe("margin: 8px 0 0 8px;");
    expect(room(loose({ shadows: [shadow()] }))).toBe("margin: 8px 0 0 12px;");
    // Away from the corner the page already has the room.
    expect(room(loose({ strokes: [stroke("outer")] }, 3, 20))).toBe("margin: 0px 0 0 5px;");
    // Above and left of the corner of the canvas the page begins at the layer, and the room comes on top.
    expect(room(loose({ strokes: [stroke("outer")] }, -50, -30))).toBe("margin: 8px 0 0 8px;");
    // A page that is narrower than the window keeps its width; in a narrow one it gives the room up.
    expect(pageRule(loose({ strokes: [stroke("outer")] }))).toContain("width: 200px; height: 100px; max-width: calc(100% - 8px);");
  });

  it("is turned with the layer, so room is made only on the sides it really leaves by", () => {
    const below = { shadows: [shadow({ blur: 0, spread: 0, offset_y: 12 })] };
    // At 30 degrees the box itself and its shadow stay right of and below the corner: no room at (50, 50).
    expect(room(loose(below, 50, 50, 30))).toBe("");
    // Turned half way round the shadow lies above the layer, a quarter left of it.
    expect(room(loose(below, 0, 0, 180))).toBe("margin: 12px 0 0 0px;");
    expect(room(loose(below, -50, 0, 90))).toBe("margin: 0px 0 0 12px;");
  });

  it("is not made for a page that is one frame: its edge is the edge of the page", () => {
    const surface = { strokes: [stroke("outer")], shadows: [shadow()] };
    const frame = (id: string, x: number) => ({ id, box: [x, 0, 200, 100], surface } as Layer);
    expect(pageRule(documentWith([frame("a", 0)]))).toBe(".lh-document { position: relative; width: 200px; height: 100px; max-width: 100%; }");
    // A second layer that is shown makes it a page with things on it; a hidden one does not count.
    expect(room(documentWith([frame("a", 0), frame("b", 300)]))).toBe("margin: 8px 0 0 12px;");
    expect(room(documentWith([frame("a", 0), { ...frame("b", 300), visible: false } as Layer]))).toBe("");
  });

  it("changes nothing where nothing reaches out", () => {
    for (const surface of [{}, { strokes: [stroke("inner")] }, { strokes: [stroke("outer", { visible: false })] }, { strokes: [stroke("outer", { sides: ["right", "bottom"] })] }, { shadows: [shadow({ kind: "inner" })] }]) {
      expect(pageRule(loose(surface))).toBe(".lh-document { position: relative; width: 200px; height: 100px; max-width: 100%; }");
    }
  });
});

describe("what the only frame of a page paints outside itself", () => {
  const stroke = (align: "inner" | "outer") => ({ id: "s", visible: true, thickness: 8, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } });
  const shadow = { id: "h", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 6, offset_y: 6, color: { r: 0, g: 0, b: 0, a: 80 } };
  const framed = (over: object = {}, inside: object = {}): Layer =>
    ({ id: "a", box: [0, 0, 200, 100], surface: { strokes: [stroke("outer")] }, inside: [{ id: "c", box: [10, 10, 40, 20], ...inside }], ...over }) as Layer;
  // HTML writes a CSS rule, React an inline style.
  const [CUT, IN_REACT] = ["clip-path: inset(0)", 'clipPath: "inset(0)"'];
  const text = (document: Document) =>
    [exportHtml(document, { format: "html" }), exportReact(document, { format: "react" }), exportReactProject(document, {})].map((result) => result.files.map((file) => String(file.content)).join("\n"));

  it("is cut at the frame's edge on every side, as Play cuts it", () => {
    // A frame left of and above the canvas corner is moved to the corner of the page.
    for (const over of [{}, { box: [-50, -30, 200, 100] }, { surface: { shadows: [shadow] } }, { surface: { corners: { radii: [20, 20, 20, 20], smooth: 0, proportion_lock: false }, strokes: [stroke("outer")] } }]) {
      const document = documentWith([framed(over)]);
      const [html, react, project] = text(document);
      expect(html).toContain(CUT);
      expect(react).toContain(IN_REACT);
      expect(project).toContain(IN_REACT);
      expect(exportTailwind(document, {}).files.map((file) => String(file.content)).join("\n")).toContain("[clip-path:inset(0)]");
    }
    // Only the frame: the layer in it has no such rule.
    const sheet = exportHtml(documentWith([framed()]), { format: "html" }).files.find((file) => file.path.endsWith(".css"))!;
    expect(String(sheet.content).split(CUT)).toHaveLength(2);
  });

  it("is left as it is wherever the frame is not the whole page at its corner, or does not clip", () => {
    const left: Array<[string, Document]> = [
      ["clip content off", documentWith([framed({ clip_content: false })])],
      ["nothing outside", documentWith([framed({ surface: { strokes: [stroke("inner")] } })])],
      ["a second layer on the page", documentWith([framed(), { id: "b", box: [300, 0, 50, 50] }])],
      ["not a frame", documentWith([framed({ kind: "rect", inside: [] })])],
      ["a turned frame", documentWith([framed({ rotation: 10 })])],
      // Away from the corner the page shows what is outside on every side, and nothing was cut there before.
      ["a frame away from the corner", documentWith([framed({ box: [40, 40, 200, 100] })])],
      ["a frame right of the corner only", documentWith([framed({ box: [40, -20, 200, 100] })])],
    ];
    for (const [name, document] of left) for (const written of text(document)) expect(written, name).not.toMatch(/clip-?path/i);
  });

  it("is not cut on a website whose screen has a frame for each of several widths", () => {
    const screen = (id: string, width: number, x: number) => ({ id, name: `Home / ${id}`, box: [x, 0, width, 500], surface: { strokes: [stroke("outer")] } }) as Layer;
    const site = exportFittedWebsite(documentWith([screen("small", 390, 0), screen("large", 1440, 500)]), { format: "html" })!;
    expect(site.files.map((file) => String(file.content)).join("\n")).not.toContain("clip-path");
  });
});
