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
