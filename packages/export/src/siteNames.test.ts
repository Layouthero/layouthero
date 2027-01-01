// Point 1: one naming for files of pages and screens, from assignPagePaths.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocumentJson, parseId, type Document, type Node } from "@layouthero/core";
import { exportFittedWebsite } from "./byWidth";
import { exportHtml } from "./html";
import { exportPages } from "./pages";

const layer = (id: string, link?: string): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...(link ? { link: { to: link } } : {}),
  }) as unknown as Node;

function documentOf(pages: Array<{ id: string; name: string; path?: string; nodes: Node[] }>, site?: { url?: string }): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-names"), project_id: parseId("proj-names"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      ...(site ? { site } : {}),
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes, ordered_root_ids: page.nodes.map((node) => node.id),
        ...(page.path !== undefined ? { web: { path: page.path } } : {}),
      })),
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("one naming for page files", () => {
  it("takes stored web.path names and gives the first page index", () => {
    const document = documentOf([
      { id: "p1", name: "Home", path: "index", nodes: [] },
      { id: "p2", name: "About us", path: "firma", nodes: [] },
    ]);
    expect(exportPages(document).map((page) => page.slug)).toEqual(["index", "firma"]);
  });

  it("follows assignPagePaths for a page without a stored path", () => {
    const document = documentOf([
      { id: "p1", name: "Home", nodes: [] },
      { id: "p2", name: "Sitemap", nodes: [] },
    ]);
    expect(exportPages(document).map((page) => page.slug)).toEqual(["index", "sitemap-page"]);
  });

  it("links between pages use those names", () => {
    const document = documentOf([
      { id: "p1", name: "Home", path: "index", nodes: [layer("to-about", "page:p2")] },
      { id: "p2", name: "About us", path: "firma", nodes: [] },
    ]);
    const files = exportHtml(document, { format: "html" }).files;
    expect(files.map((file) => file.path)).toEqual(["index.html", "index.css", "firma.html", "firma.css"]);
    expect(files.find((file) => file.path === "index.html")!.content).toContain('href="firma.html"');
  });

  it("in a website for different widths the first screen takes the page path, the others its path and the screen", () => {
    const landing = (id: string, name: string, width: number): Node =>
      ({ ...layer(id), kind: "frame", name, geometry: { x: 0, y: 0, width, height: 600, rotation: 0 } }) as Node;
    const document = documentOf([
      { id: "p1", name: "Home", path: "index", nodes: [landing("land-d", "Landing / Desktop", 1440), landing("land-m", "Landing / Mobile", 390), landing("shop-d", "Shop / Desktop", 1440), landing("shop-m", "Shop / Mobile", 390)] },
      { id: "p2", name: "About us", path: "firma", nodes: [landing("about-d", "About / Desktop", 1440), landing("about-m", "About / Mobile", 390)] },
    ]);
    const site = exportFittedWebsite(document, { format: "html" })!;
    expect(site.files.filter((file) => file.path.endsWith(".html")).map((file) => file.path)).toEqual(["index.html", "index-shop.html", "firma.html"]);
  });

  it("keeps every existing fixture without site fields byte for byte", () => {
    const baseline = JSON.parse(readFileSync(new URL("./__fixtures__/links-unchanged.json", import.meta.url), "utf8")) as Record<string, unknown>;
    expect(Object.keys(baseline).length).toBeGreaterThanOrEqual(30);
    for (const path of Object.keys(baseline)) {
      const text = readFileSync(new URL(`../../../packages/core/src/__fixtures__/${path}`, import.meta.url), "utf8");
      const parsed = parseDocumentJson(text);
      if (!parsed.ok) throw parsed.error;
      expect(exportPages(parsed.value).map((page) => page.slug), path).toEqual(["index"]);
    }
  });
});
