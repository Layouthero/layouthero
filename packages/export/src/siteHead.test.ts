// Point 2: the head of an exported page carries search and sharing fields, escaped for their place.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type PageWeb, type Node } from "@layouthero/core";
import { exportHtml } from "./html";

const node = (id: string): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as unknown as Node;

function documentOf(pages: Array<{ id: string; name: string; web?: PageWeb; nodes?: Node[] }>, site?: { url?: string; hidden?: true }): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-head"), project_id: parseId("proj-head"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      ...(site ? { site } : {}),
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes ?? [node(`n-${page.id}`)],
        ordered_root_ids: (page.nodes ?? [node(`n-${page.id}`)]).map((item) => item.id),
        ...(page.web ? { web: page.web } : {}),
      })),
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const pageText = (document: Document, path: string) => exportHtml(document, { format: "html" }).files.find((file) => file.path === path)!.content;
const headOf = (html: string) => html.slice(0, html.indexOf("</head>"));

describe("the head of an exported page", () => {
  it("writes the page title, description and sharing tags, each escaped for its place", () => {
    const document = documentOf(
      [{ id: "p1", name: "Home", web: { path: "index", title: '<Kawa & "Herbata">', description: `Opis <b> & "x" 'y'` } }, { id: "p2", name: "About us", web: { path: "firma" } }],
      { url: "https://example.com/sklep/" },
    );
    const home = headOf(pageText(document, "index.html"));
    expect(home).toContain("<title>&lt;Kawa &amp; &quot;Herbata&quot;&gt;</title>");
    expect(home).toContain('<meta name="description" content="Opis &lt;b&gt; &amp; &quot;x&quot; &#39;y&#39;">');
    expect(home).toContain('<meta property="og:title" content="&lt;Kawa &amp; &quot;Herbata&quot;&gt;">');
    expect(home).toContain('<meta property="og:description" content="Opis &lt;b&gt; &amp; &quot;x&quot; &#39;y&#39;">');
    expect(home).toContain('<meta property="og:type" content="website">');
    expect(home).toContain('<meta property="og:url" content="https://example.com/sklep">');
    expect(home).toContain('<link rel="canonical" href="https://example.com/sklep">');
    expect(home).not.toContain("https://example.com/sklep/index.html");
    expect(home).not.toContain("og:image");

    const other = headOf(pageText(document, "firma.html"));
    expect(other).toContain("<title>About us – Shop</title>");
    expect(other).toContain('<meta property="og:url" content="https://example.com/sklep/firma.html">');
    expect(other).toContain('<link rel="canonical" href="https://example.com/sklep/firma.html">');
    expect(other).toContain('<meta property="og:type" content="website">');
    expect(other).not.toContain('name="description"');
    expect(other).not.toContain("og:title");
    expect(other).not.toContain("og:description");
  });

  it("canonical of the home page is the address itself, also at the root of a domain", () => {
    const document = documentOf([{ id: "p1", name: "Home", web: { path: "index" } }], { url: "https://example.com/" });
    const home = headOf(pageText(document, "index.html"));
    expect(home).toContain('<link rel="canonical" href="https://example.com">');
    expect(home).toContain('<meta property="og:url" content="https://example.com">');
    expect(home).not.toContain("index.html");
  });

  it("does not treat an empty title as set", () => {
    const document = documentOf([{ id: "p1", name: "Home", web: { title: "   " } }]);
    const home = headOf(pageText(document, "index.html"));
    expect(home).toContain("<title>Shop</title>");
    expect(home).not.toContain("og:title");
  });

  it("marks a hidden page and every page of a hidden site noindex", () => {
    const pageHidden = documentOf([
      { id: "p1", name: "Home", web: { path: "index" } },
      { id: "p2", name: "About us", web: { path: "about", hidden: true } },
    ]);
    expect(headOf(pageText(pageHidden, "index.html"))).not.toContain('content="noindex"');
    expect(headOf(pageText(pageHidden, "about.html"))).toContain('<meta name="robots" content="noindex">');

    const siteHidden = documentOf(
      [{ id: "p1", name: "Home", web: { path: "index" } }, { id: "p2", name: "About us", web: { path: "about" } }],
      { hidden: true },
    );
    for (const file of ["index.html", "about.html"]) {
      expect(headOf(pageText(siteHidden, file)), file).toContain('<meta name="robots" content="noindex">');
    }
  });

  it("a page that sets nothing gets no new tag", () => {
    const document = documentOf([{ id: "p1", name: "Home" }]);
    const home = headOf(pageText(document, "index.html"));
    expect(home).not.toContain("og:");
    expect(home).not.toContain('name="description"');
    expect(home).not.toContain('name="robots"');
    expect(home).not.toContain('rel="icon"');
    expect(home).not.toContain('rel="canonical"');
  });
});
