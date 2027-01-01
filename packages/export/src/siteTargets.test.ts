// Point 9: Tailwind and the React project carry search and sharing fields; single-page React and unprepared exports say what they cannot write.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact } from "./html";
import { exportReactProject } from "./reactProject";
import { prepareSite } from "./siteSharing";
import { exportTailwind } from "./tailwind";

/** The smallest PNG and JPEG that can be read to their end. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...Array<number>(17).fill(0), 0, 0, 0, 1, 0x49, 0x44, 0x41, 0x54, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 18, 0xff, 0xd9]);

const node = (id: string): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as unknown as Node;

function documentOf(withUrl = true): Document {
  const home = node("n-home");
  const about = node("n-about");
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-targets"), project_id: parseId("proj-targets"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      ...(withUrl ? { site: { url: "https://example.com", icon: { asset_ref: "icon" } } } : { site: { icon: { asset_ref: "icon" } } }),
      pages: [
        { id: parseId("p1"), name: "Home", nodes: [home], ordered_root_ids: [home.id], web: { path: "index", title: "Kawa", description: "Świeża kawa", image: { asset_ref: "social" } } },
        { id: parseId("p2"), name: "About us", nodes: [about], ordered_root_ids: [about.id], web: { path: "about", title: "O nas", description: "Poznaj nas", hidden: true } },
      ],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const notes = (entries: Array<{ ruleId: string; severity: string; message: string }>) => entries.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE");

describe("site fields in Tailwind, React, the React project and plain HTML", () => {
  it("Tailwind writes the same heads, sitemap, robots and site files as HTML", async () => {
    const document = documentOf();
    const site = await prepareSite({ document, assets: { icon: PNG, social: JPG } });
    const tailwind = exportTailwind(document, { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, site });
    const content = new Map(tailwind.files.map((file) => [file.path, file.content]));
    expect(content.get("index.html")).toContain("<title>Kawa</title>");
    expect(content.get("index.html")).toContain('<meta name="description" content="Świeża kawa">');
    expect(content.get("index.html")).toContain('<meta property="og:image" content="https://example.com/og-image.jpg">');
    expect(content.get("index.html")).toContain('<link rel="canonical" href="https://example.com">');
    expect(content.get("index.html")).toContain('<link rel="icon" href="icon.png">');
    expect(content.get("about.html")).toContain('<meta name="robots" content="noindex">');
    expect(content.get("about.html")).toContain('<link rel="canonical" href="https://example.com/about.html">');
    expect(content.get("sitemap.xml")).toContain("<loc>https://example.com</loc>");
    expect(content.get("sitemap.xml")).not.toContain("/about.html");
    expect(content.get("robots.txt")).toContain("Sitemap: https://example.com/sitemap.xml");
    expect(tailwind.siteFiles?.map((file) => file.path)).toEqual(["icon.png", "og-image.jpg"]);
    expect(tailwind.diagnostics.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE")).toEqual([]);
  });

  it("the React project keeps the heads and puts the site files in public", async () => {
    const document = documentOf();
    const site = await prepareSite({ document, assets: { icon: PNG, social: JPG } });
    const project = exportReactProject(document, { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, site });
    const content = new Map(project.files.map((file) => [file.path, file.content]));
    expect(content.get("index.html")).toContain("<title>Kawa</title>");
    expect(content.get("index.html")).toContain('<meta property="og:image" content="https://example.com/og-image.jpg">');
    expect(content.get("index.html")).toContain('<link rel="icon" href="icon.png">');
    expect(content.get("about.html")).toContain('<meta name="robots" content="noindex">');
    expect(project.siteFiles?.map((file) => file.path)).toEqual(expect.arrayContaining(["icon.png", "og-image.jpg", "sitemap.xml", "robots.txt"]));
    expect(new TextDecoder().decode(project.siteFiles!.find((file) => file.path === "sitemap.xml")!.bytes)).toContain("<loc>https://example.com</loc>");
    expect(project.diagnostics.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE")).toEqual([]);
  });

  it("single-page React says in its export notes that it has no page head", async () => {
    const document = documentOf();
    const site = await prepareSite({ document, assets: { icon: PNG, social: JPG } });
    const react = exportReact(document, { format: "react", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, site });
    const said = notes(react.diagnostics);
    expect(said.some((entry) => entry.severity === "info" && /React export/i.test(entry.message) && /no page head/i.test(entry.message))).toBe(true);
    expect(said.some((entry) => /Kawa|https:\/\/example\.com|icon\.png|og-image/.test(entry.message))).toBe(false);
  });

  it("an export called without prepared site files says which configured files it did not write", () => {
    const html = exportHtml(documentOf(), { format: "html" });
    const said = notes(html.diagnostics);
    expect(said.some((entry) => entry.severity === "warning" && /site icon/i.test(entry.message))).toBe(true);
    expect(said.some((entry) => entry.severity === "warning" && /social picture/i.test(entry.message))).toBe(true);
    const home = html.files.find((file) => file.path === "index.html")!.content;
    expect(home).not.toContain("og:image");
    expect(home).not.toContain('rel="icon"');
    const tailwind = exportTailwind(documentOf(), { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true });
    expect(notes(tailwind.diagnostics).some((entry) => /site icon/i.test(entry.message))).toBe(true);
    const project = exportReactProject(documentOf(), { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true });
    expect(notes(project.diagnostics).some((entry) => /social picture/i.test(entry.message))).toBe(true);
  });
});

