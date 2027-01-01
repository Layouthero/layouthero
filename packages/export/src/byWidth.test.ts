import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportFittedWebsite, fittedScreens } from "./byWidth";
import { exportHtml } from "./html";

const frame = (id: string, name: string, x: number, width: number, height: number, children: string[] = []): Node =>
  ({
    id: parseId(id), kind: "frame", name, parent_id: null, children: children.map(parseId), visible: true, locked: false,
    geometry: { x, y: 40, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, surface: null, text: null,
  }) as unknown as Node;
const child = (id: string, parent: string): Node => ({ ...frame(id, id, 7, 50, 20), kind: "rect", parent_id: parseId(parent) }) as Node;

function documentOf(...pages: Node[][]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("prj"), title: "Shop", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: pages.map((nodes, index) => ({ id: parseId(`p${index}`), name: `P${index}`, nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id) })),
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}
const landing = () => [frame("desk", "Landing / Desktop", 0, 1440, 960, ["hero"]), child("hero", "desk"), frame("phone", "landing/Mobile", 1520, 390, 844, ["logo"]), child("logo", "phone")];

describe("a website that shows the frame that fits", () => {
  it("makes one screen of the frames with the same name before the slash, narrowest first", () => {
    expect(fittedScreens(documentOf([...landing(), frame("about", "About", 0, 1200, 500)]))).toEqual([
      { name: "Landing", variants: [{ frameId: "phone", name: "landing/Mobile", width: 390, height: 844 }, { frameId: "desk", name: "Landing / Desktop", width: 1440, height: 960 }] },
    ]);
  });

  it("offers nothing where the window has nothing to choose from", () => {
    expect(exportFittedWebsite(documentOf([frame("a", "Start", 0, 390, 844), frame("b", "Cart", 470, 390, 844)]), { format: "html" })).toBeNull();
    // Light and dark of one width, a slash without a name, a hidden frame.
    expect(exportFittedWebsite(documentOf([frame("a", "Home / Light", 0, 390, 844), frame("b", "Home / Dark", 470, 390, 844), frame("c", "/ x", 0, 100, 10), frame("d", "/ y", 0, 200, 10)]), { format: "html" })).toBeNull();
    expect(exportFittedWebsite(documentOf([frame("a", "Home / S", 0, 390, 844), { ...frame("b", "Home / L", 470, 1440, 844), visible: false }]), { format: "html" })).toBeNull();
  });

  it("writes a file for every screen, with its frames only, each at the corner, and the rules that choose one", () => {
    const site = exportFittedWebsite(documentOf([...landing(), frame("about", "O nas", 2000, 1200, 500)]), { format: "html" })!;
    expect(site.files.map((file) => file.path)).toEqual(["index.html", "index.css", "index-o-nas.html", "index-o-nas.css"]);
    const [html, css, about] = site.files.map((file) => file.content);
    expect(html).toContain("<title>Landing – Shop</title>");
    expect(html).toContain("lh-logo");
    expect(html).not.toContain("lh-about");
    expect(about).not.toContain("lh-desk");
    expect(css).not.toContain("left: 1520px");
    expect(css).toContain("left: 7px"); // a layer inside a frame stays where it is
    expect(css!.endsWith([
      ".lh-document { margin-inline: auto; width: 390px; height: 844px; }",
      "@media (width >= 1440px) { .lh-phone { display: none !important; } }",
      "@media (width < 1440px) { .lh-desk { display: none !important; } }",
      "@media (width >= 1440px) { .lh-document { width: 1440px; height: 960px; } }",
      "",
    ].join("\n"))).toBe(true);
  });

  describe("a frame of one width with layouts of its own for some widths", () => {
    const ranges = [
      { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 640 },
      { id: parseId("tablet"), name: "Tablet", min_width: 640, max_width: 1024 },
    ];
    const withRanges = (nodes: Node[], ids = ["phone", "tablet"]): Document => {
      const document = documentOf(nodes);
      document.manifest.breakpoints = ranges;
      const desk = nodes.find((node) => node.id.value === "desk")!;
      desk.width_overrides = ids.map((id) => ({ range_ids: [parseId(id)], set: { size_mode: ["fixed", "hug"] } }));
      return document;
    };

    it("follows the window, and takes over from the narrower frame where its own layouts begin", () => {
      const document = withRanges(landing());
      expect(fittedScreens(document)[0]!.variants.map(({ frameId, width, from }) => [frameId, width, from])).toEqual([["phone", 390, undefined], ["desk", 1440, 640]]);
      const site = exportFittedWebsite(document, { format: "html" })!;
      const css = site.files[1]!.content;
      expect(css).toContain("@media (width < 640px) { .lh-desk { display: none !important; } }");
      expect(css).toContain("@media (width >= 640px) { .lh-phone { display: none !important; } }");
      expect(css).toContain("@media (width >= 640px) { .lh-document { width: 100%; height: auto; } }");
      expect(css).toContain("@media (640px <= width < 1024px) {");
      expect(css).not.toContain("1440px) {");
      expect(site.diagnostics.map((entry) => [entry.ruleId, entry.severity, entry.nodeId?.value]).filter(([rule]) => String(rule).startsWith("WIDTH_"))).toEqual([["WIDTH_RANGES_IN_WEBSITE", "info", "desk"]]);
    });

    it("is a website of its own when it is the only frame", () => {
      const site = exportFittedWebsite(withRanges(landing().slice(0, 2)), { format: "html" })!;
      expect(site.files.map((file) => file.path)).toEqual(["index.html", "index.css"]);
      expect(site.files[1]!.content).toContain(".lh-document { margin-inline: auto; width: 100%; height: auto; }");
      expect(site.files[1]!.content).toContain("@media (0px <= width < 640px) {");
    });

    it("stays as it was when no layer uses the ranges, or when the frame fills the width already", () => {
      const unused = documentOf(landing());
      unused.manifest.breakpoints = ranges;
      expect(exportFittedWebsite(unused, { format: "html" })).toEqual(exportFittedWebsite(documentOf(landing()), { format: "html" }));
      const filling = withRanges(landing().slice(0, 2));
      filling.manifest.pages[0]!.nodes[0]!.size_mode = ["fill", "fixed"];
      expect(exportFittedWebsite(filling, { format: "html" })).toBeNull();
    });
  });

  it("does not touch the document or the plain export", () => {
    const document = documentOf(landing());
    const before = JSON.stringify(document);
    const plain = JSON.stringify(exportHtml(document, { format: "html" }).files);
    exportFittedWebsite(document, { format: "html" });
    expect(JSON.stringify(document)).toBe(before);
    expect(JSON.stringify(exportHtml(document, { format: "html" }).files)).toBe(plain);
  });
});
