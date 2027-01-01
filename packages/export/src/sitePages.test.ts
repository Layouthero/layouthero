// Points 3 and 4: sitemap.xml and robots.txt, hidden pages and canonical links of a fitted website.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportFittedWebsite } from "./byWidth";
import { exportHtml } from "./html";

const frame = (id: string, name: string, width = 800, height = 600): Node =>
  ({
    id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width, height, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as unknown as Node;

function documentOf(
  pages: Array<{ id: string; name: string; path?: string; hidden?: true; nodes?: Node[] }>,
  site?: { url?: string; hidden?: true },
): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-pages"), project_id: parseId("proj-pages"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      ...(site ? { site } : {}),
      pages: pages.map((page) => {
        const nodes = page.nodes ?? [frame(`n-${page.id}`, `N ${page.id}`)];
        return {
          id: parseId(page.id), name: page.name, nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id),
          ...(page.path !== undefined || page.hidden ? { web: { ...(page.path !== undefined ? { path: page.path } : {}), ...(page.hidden ? { hidden: true as const } : {}) } } : {}),
        };
      }),
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const filesOf = (document: Document) => Object.fromEntries(exportHtml(document, { format: "html" }).files.map((file) => [file.path, file.content]));
const diagnosticsOf = (document: Document) => exportHtml(document, { format: "html" }).diagnostics;

describe("sitemap and robots", () => {
  it("writes neither without an address", () => {
    const document = documentOf([{ id: "p1", name: "Home" }, { id: "p2", name: "About us" }]);
    const files = filesOf(document);
    expect(files["sitemap.xml"]).toBeUndefined();
    expect(files["robots.txt"]).toBeUndefined();
    expect(diagnosticsOf(document).map((entry) => entry.ruleId)).not.toContain("SITE_SHARING_NOTE");
  });

  it("at the root of a domain writes sitemap.xml and robots.txt naming the sitemap, and forbids nothing", () => {
    const document = documentOf(
      [{ id: "p1", name: "Home", path: "index" }, { id: "p2", name: "About us", path: "firma" }],
      { url: "https://example.com" },
    );
    const files = filesOf(document);
    expect(files["sitemap.xml"]).toContain("<loc>https://example.com</loc>");
    expect(files["sitemap.xml"]).toContain("<loc>https://example.com/firma.html</loc>");
    expect(files["robots.txt"]).toContain("Sitemap: https://example.com/sitemap.xml");
    expect(files["robots.txt"]).toContain("Allow: /");
    expect(files["robots.txt"]).not.toContain("Disallow");
  });

  it("in a folder writes sitemap.xml, not robots.txt, and says why", () => {
    const document = documentOf(
      [{ id: "p1", name: "Home", path: "index" }, { id: "p2", name: "About us", path: "firma" }],
      { url: "https://example.com/sklep/" },
    );
    const files = filesOf(document);
    expect(files["sitemap.xml"]).toContain("<loc>https://example.com/sklep</loc>");
    expect(files["sitemap.xml"]).not.toContain("https://example.com/sklep/index.html");
    expect(files["sitemap.xml"]).toContain("<loc>https://example.com/sklep/firma.html</loc>");
    expect(files["robots.txt"]).toBeUndefined();
    const notes = diagnosticsOf(document).filter((entry) => entry.ruleId === "SITE_SHARING_NOTE");
    expect(notes.some((entry) => /robots\.txt/.test(entry.message) && /root of a domain|folder/i.test(entry.message))).toBe(true);
  });

  it("escapes addresses for XML", () => {
    const document = documentOf(
      [{ id: "p1", name: "Home", path: "index" }, { id: "p2", name: "About us", path: "firma" }],
      { url: "https://example.com/a&b's" },
    );
    const sitemap = filesOf(document)["sitemap.xml"]!;
    expect(sitemap).toContain("<loc>https://example.com/a&amp;b&#39;s</loc>");
    expect(sitemap).toContain("<loc>https://example.com/a&amp;b&#39;s/firma.html</loc>");
  });

  it("leaves a hidden page out of the sitemap and never forbids it in robots.txt", () => {
    const hiddenPage = documentOf(
      [{ id: "p1", name: "Home", path: "index" }, { id: "p2", name: "Secret", path: "secret", hidden: true }],
      { url: "https://example.com" },
    );
    const files = filesOf(hiddenPage);
    expect(files["sitemap.xml"]).toContain("https://example.com</loc>");
    expect(files["sitemap.xml"]).not.toContain("secret");
    expect(files["robots.txt"]).not.toContain("secret");
    expect(files["robots.txt"]).not.toContain("Disallow");

    const hiddenSite = documentOf(
      [{ id: "p1", name: "Home", path: "index" }, { id: "p2", name: "About us", path: "about" }],
      { url: "https://example.com", hidden: true },
    );
    const hiddenFiles = filesOf(hiddenSite);
    expect(hiddenFiles["sitemap.xml"]).not.toContain("https://example.com/about.html");
    expect(hiddenFiles["sitemap.xml"]).not.toContain("<loc>https://example.com</loc>");
    expect(hiddenFiles["robots.txt"]).not.toContain("Disallow");
  });
});

describe("sitemap and canonical links of a website for different widths", () => {
  it("has one address per page in the sitemap, and every screen of a page points at the page's canonical", () => {
    const document = documentOf(
      [
        { id: "p1", name: "Home", path: "index", nodes: [frame("land-d", "Landing / Desktop", 1440), frame("land-m", "Landing / Mobile", 390), frame("shop-d", "Shop / Desktop", 1440), frame("shop-m", "Shop / Mobile", 390)] },
        { id: "p2", name: "About us", path: "firma", nodes: [frame("about-d", "About / Desktop", 1440), frame("about-m", "About / Mobile", 390), frame("team-d", "Team / Desktop", 1440), frame("team-m", "Team / Mobile", 390)] },
      ],
      { url: "https://example.com" },
    );
    const site = exportFittedWebsite(document, { format: "html" })!;
    const files = Object.fromEntries(site.files.filter((file) => file.path.endsWith(".html")).map((file) => [file.path, file.content]));
    expect(Object.keys(files).sort()).toEqual(["firma-team.html", "firma.html", "index-shop.html", "index.html"]);
    const canonical = (html: string) => /<link rel="canonical" href="([^"]*)">/.exec(html)?.[1];
    expect([canonical(files["index.html"]!), canonical(files["index-shop.html"]!)]).toEqual(["https://example.com", "https://example.com"]);
    expect([canonical(files["firma.html"]!), canonical(files["firma-team.html"]!)]).toEqual(["https://example.com/firma.html", "https://example.com/firma.html"]);
    const sitemap = site.files.find((file) => file.path === "sitemap.xml")!.content;
    expect(sitemap.match(/<loc>/g)).toHaveLength(2);
    expect(sitemap).toContain("<loc>https://example.com</loc>");
    expect(sitemap).toContain("<loc>https://example.com/firma.html</loc>");
    expect(sitemap).not.toContain("index-shop");
    expect(sitemap).not.toContain("firma-team");
    expect(site.files.some((file) => file.path === "robots.txt")).toBe(true);
  });
});
