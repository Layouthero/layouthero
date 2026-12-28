// A picture in animated_pictures plays in the HTML family: an image layer becomes a
// <picture> with the still for reduced motion, a fill keeps its GIF and swaps in the
// still under the same media condition. A picture not in the list is its still only.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type FillLayer, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const GIF = "pic.gif";
const STILL = "pic-still.png";

function node(over: Partial<Node>): Node {
  return {
    id: parseId("n1"),
    kind: over.kind ?? "rect",
    name: "n1",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    ...over,
  } as Node;
}

function documentOf(nodes: Node[], animated?: readonly string[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: [nodes[0]!.id] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
    ...(animated ? { animated_pictures: [...animated] } : {}),
  } as Document;
}

const imageFill = (asset_ref: string): FillLayer => ({
  id: "f",
  visible: true,
  opacity: 1,
  blend: "normal",
  paint: { kind: "image", asset_ref, status: "ok" },
});

const animated = new Set([GIF]);

/** The still stands in a rule of the layer itself: a rule without a name in front moves nothing. */
const STILL_RULE = /@media \(prefers-reduced-motion: reduce\) \{\s*\.lh-id-[\w-]+ \{\s*background-image: url\("assets\/pic-still\.png"\)/;

describe("an animated picture in the HTML family", () => {
  it("keeps an image layer a background, so its corners and inner strokes hold, with the still for reduced motion", () => {
    const stroke = { id: "s", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 0, b: 0, a: 255 } }, width: 4, align: "inside" };
    const doc = documentOf([node({ kind: "image", asset_ref: GIF, surface: { corners: { radii: [20, 20, 20, 20], smoothing: 0 }, strokes: [stroke] } as never })], [GIF]);
    const out = exportHtml(doc, { format: "html", animatedPictures: animated });
    const html = out.files.find((file) => file.path.endsWith(".html"))!.content;
    const css = out.files.find((file) => file.path.endsWith(".css"))!.content;
    expect(html).not.toContain("<img");
    const rule = css.slice(css.indexOf(".lh-n1 {"));
    const own = rule.slice(0, rule.indexOf("}"));
    expect(own).toContain(`background-image: url("assets/${GIF}")`);
    expect(own).toContain("border-radius: 20px");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toMatch(STILL_RULE);
  });

  it("writes an image layer without a look of its own the same way", () => {
    const out = exportHtml(documentOf([node({ kind: "image", asset_ref: GIF })], [GIF]), { format: "html", animatedPictures: animated });
    const css = out.files.find((file) => file.path.endsWith(".css"))!.content;
    expect(css).toContain(`background-image: url("assets/${GIF}");`);
    expect(css).toMatch(STILL_RULE);
  });

  it("writes a picture fill with the still under reduced motion", () => {
    const doc = documentOf([node({ surface: { fills: [imageFill(GIF)] } })], [GIF]);
    const out = exportHtml(doc, { format: "html", animatedPictures: animated });
    const css = out.files.find((file) => file.path.endsWith(".css"))!.content;
    expect(css).toContain(`background-image: url("assets/${GIF}");`);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toMatch(STILL_RULE);
  });

  it("writes a React picture the same way", () => {
    const doc = documentOf([node({ kind: "image", asset_ref: GIF })], [GIF]);
    const out = exportReact(doc, { format: "react", animatedPictures: animated });
    const all = out.files.map((file) => file.content).join("\n");
    expect(all).toContain(`assets/${GIF}`);
    expect(all).toContain("@media (prefers-reduced-motion: reduce)");
    expect(all).toContain(`assets/${STILL}`);
  });

  it("writes a Tailwind picture fill with the still under reduced motion", () => {
    const doc = documentOf([node({ surface: { fills: [imageFill(GIF)] } })], [GIF]);
    const out = exportTailwind(doc, { animatedPictures: animated });
    expect(out.files.map((file) => file.content).join("\n")).toMatch(/reduced-motion: reduce\) \{\s*\.[\w-]+ \{\s*background-image: url\("assets\/pic-still\.png"\)/);
  });

  it("leaves an older project alone: a GIF not in the list is a plain background, as before", () => {
    // No animated_pictures at all: the document was made before moving pictures were listed.
    const doc = documentOf([node({ kind: "image", asset_ref: "old.gif" })]);
    const out = exportHtml(doc, { format: "html", animatedPictures: animated });
    const all = out.files.map((file) => file.content).join("\n");
    expect(all).not.toContain("<picture>");
    expect(all).not.toContain("prefers-reduced-motion");
    expect(all).toContain('background-image: url("assets/old.gif")');
    const react = exportReact(doc, { format: "react", animatedPictures: animated });
    expect(react.files.map((file) => file.content).join("\n")).not.toContain('"picture"');
  });

  it("writes a picture that is not in the list as its still only", () => {
    // The caller names a GIF that is not in the list by its first-frame file.
    const doc = documentOf([node({ kind: "image", asset_ref: "still.png" })]);
    const out = exportHtml(doc, { format: "html", animatedPictures: animated });
    const all = out.files.map((file) => file.content).join("\n");
    expect(all).not.toContain("<picture>");
    expect(all).not.toContain(".gif");
    expect(all).toContain('background-image: url("assets/still.png")');
  });
});
