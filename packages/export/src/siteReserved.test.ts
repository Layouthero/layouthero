// Point 8: pages whose names look like generated site files never overwrite sitemap.xml, robots.txt, the icon or the picture.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "./html";
import { prepareSite } from "./siteSharing";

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

function documentOf(): Document {
  const names = ["Home", "Sitemap", "Robots", "Icon", "og-image"];
  const pages = names.map((name, index) => {
    const item = node(`n-${index + 1}`);
    return {
      id: parseId(`p${index + 1}`), name, nodes: [item], ordered_root_ids: [item.id],
      ...(index === 0 ? { web: { path: "index", image: { asset_ref: "social" } } } : {}),
    };
  });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-reserved"), project_id: parseId("proj-reserved"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      site: { url: "https://example.com", icon: { asset_ref: "icon" } },
      pages,
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("reserved names", () => {
  it("writes the generated site files beside pages called sitemap, robots, icon and og-image without any overwrite", async () => {
    const document = documentOf();
    const site = await prepareSite({ document, assets: { icon: PNG, social: JPG } });
    const html = exportHtml(document, { format: "html", site });
    const content = new Map(html.files.map((file) => [file.path, file.content]));
    const binary = new Map((html.siteFiles ?? []).map((file) => [file.path, file.bytes]));
    const allPaths = [...content.keys(), ...binary.keys()].map((path) => path.toLowerCase());
    expect(new Set(allPaths).size).toBe(allPaths.length);

    expect(content.get("sitemap.xml")).toContain("<loc>https://example.com</loc>");
    expect(content.get("sitemap.xml")).toContain("sitemap-page.html");
    expect(content.get("sitemap.xml")).not.toContain("Sitemap");
    expect(content.get("robots.txt")).toContain("Sitemap: https://example.com/sitemap.xml");
    expect(content.get("robots.txt")).not.toContain("Disallow");
    expect(content.has("sitemap.xml.html")).toBe(false);
    expect(content.get("sitemap-page.html")).toBeDefined();
    expect(content.get("robots-page.html")).toBeDefined();
    expect(content.get("icon.html")).toBeDefined();
    expect(content.get("og-image.html")).toBeDefined();
    expect(Buffer.from(binary.get("icon.png")!).equals(Buffer.from(PNG))).toBe(true);
    expect(Buffer.from(binary.get("og-image.jpg")!).equals(Buffer.from(JPG))).toBe(true);
    // The pages whose names look like the generated files keep their own titles and files.
    expect(content.get("sitemap-page.html")).toContain("<title>Sitemap – Shop</title>");
    expect(content.get("robots-page.html")).toContain("<title>Robots – Shop</title>");
    expect(content.get("icon.html")).toContain("<title>Icon – Shop</title>");
    expect(content.get("og-image.html")).toContain("<title>og-image – Shop</title>");
  });
});
