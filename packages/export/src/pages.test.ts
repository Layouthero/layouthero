import { describe, expect, it } from "vitest";
import { parseId, slugOf, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "./html";
import { exportPages, languageOf } from "./pages";
import { exportReactProject } from "./reactProject";
import { exportTailwind } from "./tailwind";

const layer = (id: string, characters: string | null, width: number, fill = false): Node =>
  ({
    id: parseId(id), kind: characters === null ? "frame" : "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: [fill ? "fill" : "fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, surface: null,
    text: characters === null ? null : { characters, typography_token: null, font_family: "Lato", font_size: 16, line_height: 20 },
    ...(fill ? { width_overrides: [{ range_ids: [parseId("phone")], set: { visible: false } }] } : {}),
  }) as unknown as Node;

function documentOf(pages: Array<[name: string, nodes: Node[]]>): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-p"), project_id: parseId("proj-p"), title: "Shop", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: pages.map(([name, nodes], index) => ({ id: parseId(`p${index}`), name, nodes, ordered_root_ids: nodes.map((node) => node.id) })),
      breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}
const two = documentOf([["Oferta", [layer("kawa", "Świeżo palona kawa", 800)]], ["O nas", [layer("story", "The story of our shop", 500, true)]]]);
const text = (files: ReadonlyArray<{ path: string; content: string }>, name: string) => files.find((file) => file.path === name)!.content;

describe("one file per page", () => {
  it("names files after the pages, each name once and safe on every system", () => {
    const names = ["Start", "O nas / Żółć", "o-nas żółć", "index", "首页", "CON", "../x"].map((name): [string, Node[]] => [name, []]);
    expect(exportPages(documentOf(names)).map((page) => page.slug)).toEqual(["index", "o-nas-zolc", "o-nas-zolc-2", "index-page", "page-5", "page-con", "x"]);
    expect(slugOf("Straße Łódź")).toBe("strasse-lodz");
  });

  it("HTML: a page has only its own layers, size, language and rules", () => {
    const { files } = exportHtml(two, { format: "html" });
    expect(files.map((file) => file.path)).toEqual(["index.html", "index.css", "o-nas.html", "o-nas.css"]);
    expect(text(files, "index.html")).toMatch(/<html lang="pl">[\s\S]*<title>Oferta – Shop<\/title>/);
    expect(text(files, "o-nas.html")).toMatch(/<html lang="en">[\s\S]*<title>O nas – Shop<\/title>/);
    expect(text(files, "index.html")).not.toContain("lh-story");
    expect(text(files, "index.css")).toContain("position: relative; width: 800px;");
    expect(text(files, "index.css")).not.toContain("@media (0px");
    expect(text(files, "o-nas.css")).toContain("position: relative; width: 500px;");
    expect(text(files, "o-nas.css")).toContain("@media (0px <= width < 600px)");
  });

  it("React and Tailwind: the shared style sheet sizes each page by its own class", () => {
    const react = exportReactProject(two).files;
    const tailwind = exportTailwind(two).files;
    for (const [css, page] of [[text(react, "src/styles.css"), text(react, "src/App.tsx")], [text(tailwind, "tailwind.css"), text(tailwind, "o-nas.html")]] as const) {
      expect(css).toContain(".lh-page-1 { width: 800px; height: 100px; }");
      expect(css).toContain(".lh-page-2 { width: 100%; }");
      expect(css).not.toContain(".lh-document { width: 100%; }");
      expect(page).toContain("lh-document lh-page-2");
    }
    expect(text(react, "o-nas.html")).toContain('data-page="o-nas"');
    expect(text(react, "vite.config.ts")).toContain('input: ["index.html","o-nas.html"]');
    expect(text(tailwind, "tailwind.css")).toContain('@source "./index.html";\n@source "./o-nas.html";');
  });

  it("a document with one page is saved as index.html, which a web server opens by itself", () => {
    const one = documentOf([["Oferta", two.manifest.pages[0]!.nodes]]);
    expect(exportHtml(one, { format: "html" }).files.map((file) => file.path)).toEqual(["index.html", "index.css"]);
    expect(text(exportHtml(one, { format: "html" }).files, "index.html")).toContain("<title>Shop</title>");
    expect(text(exportReactProject(one).files, "src/App.tsx")).not.toContain("lh-page-");
    expect(text(exportTailwind(one).files, "index.html")).not.toContain("lh-page-");
  });

  it("a page without a name has the title of the project, and no dash in front of it", () => {
    const { files } = exportHtml(documentOf([["Oferta", two.manifest.pages[0]!.nodes], [" ", two.manifest.pages[1]!.nodes]]), { format: "html" });
    const pages = files.filter((file) => file.path.endsWith(".html"));
    expect(pages.map((file) => /<title>(.*)<\/title>/.exec(file.content)![1])).toEqual(["Oferta – Shop", "Shop"]);
  });

  it("tells languages apart and does not guess without a sign", () => {
    expect(["Zamów kawę do domu", "Order coffee for your home", "Unsere Kaffees für zu Hause", "コーヒーを注文する", "咖啡", "مرحبا بالعالم", "Coffee 24", ""].map(languageOf)).toEqual(["pl", "en", "de", "ja", "zh", "ar", null, null]);
  });
});
