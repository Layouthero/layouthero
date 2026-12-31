/**
 * @vitest-environment node
 *
 * A height in percent of a grid row that only this layer would make higher is its own height, on the canvas and in the
 * HTML export alike.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";

const half = { size_rel: { height: { percent: 50, of: "parent" } } };

function build(tracks: boolean): Document {
  const document = F.emptyDocument();
  const page = document.manifest.pages[0]!;
  const grid = F.leaf("all", "frame", null, [0, 0, 100, 300], {
    layout: { kind: "grid", columns: 2, gap: 0, row_gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", ...(tracks ? { column_tracks: [{ kind: "px", value: 50 }, { kind: "px", value: 50 }] } : {}) },
  });
  const layers: Node[] = [
    F.leaf("alone", "rect", "all", [0, 0, 30, 80], half),
    F.leaf("also", "rect", "all", [0, 0, 30, 60], half),
    F.leaf("beside", "rect", "all", [0, 0, 30, 80], half),
    F.leaf("other", "rect", "all", [0, 0, 30, 40]),
    F.leaf("least", "rect", "all", [0, 0, 30, 70], { ...half, min: [0, 12] }),
    F.leaf("apart", "rect", "all", [0, 0, 30, 20], { ...half, margin: { top: 11 } }),
  ];
  grid.children = layers.map((node) => node.id);
  page.nodes = [grid, ...layers];
  page.ordered_root_ids = [grid.id];
  return F.storeOf(document).getDocument() as Document;
}

describe.skipIf(!F.hasWasm)("a percent of a row nothing else makes", () => {
  let renderer: RustRenderer;
  beforeAll(async () => { renderer = await F.openRenderer(); });
  afterAll(() => renderer?.dispose());

  it.each([false, true])("keeps the layer's own height (sized columns: %s)", (tracks) => {
    const document = build(tracks);
    const boxes = new Map(renderer.projectFrame!(document, 300, 300, { profile: "shapes" }).nodes.map((node) => [node.id, node.height]));
    expect(["alone", "also", "beside", "least", "apart"].map((id) => boxes.get(id))).toEqual([80, 60, 20, 70, 20]);
    const html = exportHtml(document, { format: "html" } as never).files.map((file) => file.content).join("\n");
    const height = (id: string) => /(?:^|[\s;{])height: ([^;]+);/.exec(new RegExp(`\\.lh-${id} \\{[^}]*\\}`).exec(html)![0])?.[1];
    expect(["alone", "also", "beside", "least", "apart"].map(height)).toEqual(["80px", "60px", "50%", "70px", "20px"]);
  });

  it.each([["in the range", false], ["outside the range", true]] as const)("keeps it at the widths where it is alone in its row: %s", (_, swap) => {
    // Two columns stand the percent beside a layer; one column leaves it alone.
    const document = build(false);
    const page = document.manifest.pages[0]!;
    const [grid] = page.nodes;
    const layers = page.nodes.filter((node) => ["beside", "other"].includes(node.id.value));
    const two = grid!.layout as Extract<Node["layout"], { kind: "grid" }>;
    grid!.children = layers.map((node) => node.id);
    grid!.size_mode = ["fill", "fixed"];
    grid!.layout = { ...two, columns: swap ? 1 : 2 };
    grid!.width_overrides = [{ range_ids: [parseId("narrow")], set: { layout: { ...two, columns: swap ? 2 : 1 } } }];
    page.nodes = [grid!, ...layers];
    document.manifest.breakpoints = [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 200 }];
    grid!.geometry.width = 100;
    const checked = F.storeOf(document).getDocument() as Document;
    const drawn = (width: number) => {
      const at = structuredClone(checked);
      const root = at.manifest.pages[0]!.nodes[0]!;
      root.size_mode = ["fixed", "fixed"];
      root.geometry.width = width;
      return renderer.projectFrame!(at, 600, 300, { profile: "shapes" }).nodes.find((node) => node.id === "beside")!.height;
    };
    expect([drawn(100), drawn(400)]).toEqual(swap ? [20, 80] : [80, 20]);
    const html = exportHtml(checked, { format: "html" } as never).files.map((file) => file.content).join("\n");
    const at = html.indexOf("@media (0px");
    const height = (css: string) => /\.lh-beside \{[^}]*?[\s;{]height: ([^;]+);/.exec(css)?.[1];
    expect([height(html.slice(at)), height(html.slice(0, at))]).toEqual(swap ? ["50%", "80px"] : ["80px", "50%"]);
  });
});
