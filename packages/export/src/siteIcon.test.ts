// Point 6: the site icon is a PNG up to 1 MB; anything else leaves a note and no file.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "./html";
import { prepareSite } from "./siteSharing";

/** The smallest PNG and JPEG that can be read to their end. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...Array<number>(17).fill(0), 0, 0, 0, 1, 0x49, 0x44, 0x41, 0x54, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 18, 0xff, 0xd9]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');

const node = (id: string): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as unknown as Node;

function documentOf(icon?: string, url?: string): Document {
  const item = node("n1");
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-icon"), project_id: parseId("proj-icon"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      ...(icon !== undefined || url !== undefined ? { site: { ...(url !== undefined ? { url } : {}), ...(icon !== undefined ? { icon: { asset_ref: icon } } : {}) } } : {}),
      pages: [{ id: parseId("p1"), name: "Home", nodes: [item], ordered_root_ids: [item.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const notes = (entries: Array<{ ruleId: string; message: string }>) => entries.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE");

describe("the site icon", () => {
  it("writes a PNG icon and links it from every page", async () => {
    const document = documentOf("icon-hash", "https://example.com");
    const site = await prepareSite({ document, assets: { "icon-hash": PNG } });
    expect(site.files.map((file) => [file.path, file.mimeType])).toEqual([["icon.png", "image/png"]]);
    expect(site.files[0]!.bytes).toEqual(PNG);
    expect(site.iconPath).toBe("icon.png");
    expect(site.diagnostics).toEqual([]);
    const html = exportHtml(document, { format: "html", site });
    expect(html.files.find((file) => file.path === "index.html")!.content).toContain('<link rel="icon" href="icon.png">');
    expect(html.siteFiles?.map((file) => file.path)).toEqual(["icon.png"]);
  });

  it("writes a PNG icon also without an address", async () => {
    const document = documentOf("icon-hash");
    const site = await prepareSite({ document, assets: { "icon-hash": PNG } });
    expect(site.files.map((file) => file.path)).toEqual(["icon.png"]);
    expect(site.iconPath).toBe("icon.png");
    expect(exportHtml(document, { format: "html", site }).files.find((file) => file.path === "index.html")!.content).toContain('<link rel="icon" href="icon.png">');
  });

  it("refuses a JPEG or SVG icon, saying PNG is required, and links nothing", async () => {
    for (const [bytes, kind] of [[JPG, "JPEG"], [SVG, "SVG"]] as const) {
      const document = documentOf("icon-hash");
      const site = await prepareSite({ document, assets: { "icon-hash": bytes } });
      expect(site.files, kind).toEqual([]);
      expect(site.iconPath).toBeUndefined();
      expect(notes(site.diagnostics).some((entry) => /PNG/i.test(entry.message) && /icon/i.test(entry.message))).toBe(true);
      expect(exportHtml(document, { format: "html", site }).files.find((file) => file.path === "index.html")!.content).not.toContain('rel="icon"');
    }
  });

  it("refuses an icon over 1 MB and one that is missing, with a note", async () => {
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(PNG);
    const tooBig = await prepareSite({ document: documentOf("icon-hash"), assets: { "icon-hash": big } });
    expect(tooBig.files).toEqual([]);
    expect(notes(tooBig.diagnostics).some((entry) => /1 MB/i.test(entry.message))).toBe(true);

    const missing = await prepareSite({ document: documentOf("gone"), assets: {} });
    expect(missing.files).toEqual([]);
    expect(notes(missing.diagnostics).length).toBeGreaterThan(0);
  });
});
