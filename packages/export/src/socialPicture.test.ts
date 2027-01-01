// Point 5: social pictures from a stored PNG/JPEG or a frame drawn at 1,200 px, with notes when one cannot be written.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type PageWebImage } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { exportHtml } from "./html";
import { prepareSite } from "./siteSharing";

/** The smallest PNG and JPEG that can be read to their end. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...Array<number>(17).fill(0), 0, 0, 0, 1, 0x49, 0x44, 0x41, 0x54, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 18, 0xff, 0xd9]);

const node = (id: string, name: string, extra: Partial<Node> = {}): Node =>
  ({
    id: parseId(id), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 600, height: 300, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  }) as unknown as Node;

function documentOf(pages: Array<{ id: string; name: string; path?: string; image?: PageWebImage; nodes?: Node[] }>, url?: string): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-social"), project_id: parseId("proj-social"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      ...(url !== undefined ? { site: { url } } : {}),
      pages: pages.map((page) => {
        const nodes = page.nodes ?? [node(`n-${page.id}`, `N ${page.id}`)];
        return {
          id: parseId(page.id), name: page.name, nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id),
          ...(page.path !== undefined || page.image !== undefined ? { web: { ...(page.path !== undefined ? { path: page.path } : {}), ...(page.image !== undefined ? { image: page.image } : {}) } } : {}),
        };
      }),
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function fakeRenderer(calls: { count: number }, frameWidth = 600, frameHeight = 300): RustRenderer {
  return {
    projectFrame(_document: Document, _width: number, _height: number, options?: { raster?: boolean; region?: { width: number; height: number } }) {
      if (options?.raster === false) {
        return { nodes: [{ id: "hero", x: 0, y: 0, width: frameWidth, height: frameHeight, painted: true }], diagnostics: [], width: 1, height: 1, rgba: new Uint8Array(4) };
      }
      calls.count += 1;
      const width = Math.round(options?.region?.width ?? 1);
      const height = Math.round(options?.region?.height ?? 1);
      return { nodes: [], diagnostics: [], width, height, rgba: new Uint8Array(width * height * 4).fill(180) };
    },
    registerAsset: () => ({ ok: true }),
  } as unknown as RustRenderer;
}

const notes = (entries: Array<{ ruleId: string; message: string }>) => entries.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE");
const headOf = (html: string) => html.slice(0, html.indexOf("</head>"));

describe("social pictures", () => {
  it("writes a stored PNG or JPEG beside the site, and points og:image at it with an address", async () => {
    const document = documentOf(
      [
        { id: "p1", name: "Home", path: "index", image: { asset_ref: "png-hash" } },
        { id: "p2", name: "About us", path: "firma", image: { asset_ref: "jpg-hash" } },
      ],
      "https://example.com/",
    );
    const site = await prepareSite({ document, assets: { "png-hash": PNG, "jpg-hash": JPG } });
    expect(site.files.map((file) => [file.path, file.mimeType])).toEqual([["og-image.png", "image/png"], ["og-firma.jpg", "image/jpeg"]]);
    expect(site.files[0]!.bytes).toEqual(PNG);
    expect(site.diagnostics).toEqual([]);
    const html = exportHtml(document, { format: "html", site });
    expect(html.siteFiles?.map((file) => file.path)).toEqual(["og-image.png", "og-firma.jpg"]);
    const files = Object.fromEntries(html.files.map((file) => [file.path, file.content]));
    expect(headOf(files["index.html"]!)).toContain('<meta property="og:image" content="https://example.com/og-image.png">');
    expect(headOf(files["firma.html"]!)).toContain('<meta property="og:image" content="https://example.com/og-firma.jpg">');
  });

  it("without an address writes no picture and no og:image, and says so", async () => {
    const document = documentOf([{ id: "p1", name: "Home", path: "index", image: { asset_ref: "png-hash" } }]);
    const site = await prepareSite({ document, assets: { "png-hash": PNG } });
    expect(site.files).toEqual([]);
    expect(site.imagePaths).toEqual({});
    expect(notes(site.diagnostics).some((entry) => /address/i.test(entry.message))).toBe(true);
    const html = exportHtml(document, { format: "html", site });
    const home = headOf(html.files.find((file) => file.path === "index.html")!.content);
    expect(home).not.toContain("og:image");
    expect(html.diagnostics.some((entry) => entry.ruleId === "SITE_SHARING_NOTE")).toBe(true);
  });

  it("a stored picture over 5 MB or of another kind is not written, with a note", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    const tooBig = await prepareSite({ document: documentOf([{ id: "p1", name: "Home", image: { asset_ref: "big" } }], "https://example.com"), assets: { big } });
    expect(tooBig.files).toEqual([]);
    expect(notes(tooBig.diagnostics).some((entry) => /5 MB|5 MiB|limit/i.test(entry.message))).toBe(true);

    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const other = await prepareSite({ document: documentOf([{ id: "p1", name: "Home", image: { asset_ref: "gif" } }], "https://example.com"), assets: { gif } });
    expect(other.files).toEqual([]);
    expect(notes(other.diagnostics).some((entry) => /PNG or JPEG/i.test(entry.message))).toBe(true);

    const missing = await prepareSite({ document: documentOf([{ id: "p1", name: "Home", image: { asset_ref: "gone" } }], "https://example.com"), assets: {} });
    expect(missing.files).toEqual([]);
    expect(notes(missing.diagnostics).length).toBeGreaterThan(0);
  });

  it("draws a frame 1,200 px wide in its proportions", async () => {
    const hero = node("hero", "Hero");
    const document = documentOf([{ id: "p1", name: "Home", path: "index", image: { node_id: parseId("hero") }, nodes: [hero] }], "https://example.com");
    const calls = { count: 0 };
    const site = await prepareSite({ document, renderer: fakeRenderer(calls) });
    expect(site.files.map((file) => [file.path, file.mimeType])).toEqual([["og-image.png", "image/png"]]);
    expect(site.imagePaths["p1"]).toBe("og-image.png");
    expect(calls.count).toBeGreaterThan(0);
    const bytes = site.files[0]!.bytes;
    expect(Array.from(bytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(600);
    expect(site.diagnostics).toEqual([]);
  });

  it("leaves what is private inside the frame out of the picture, unless a person asks for it", async () => {
    const nodes = [node("hero", "Hero", { children: [parseId("open"), parseId("price")] }), node("open", "Open", { parent_id: parseId("hero") }), node("price", "Price", { parent_id: parseId("hero"), semantic_role: "private" })];
    const document = documentOf([{ id: "p1", name: "Home", path: "index", image: { node_id: parseId("hero") }, nodes }], "https://example.com");
    for (const [includePrivate, expected] of [[undefined, ["hero", "open"]], [true, ["hero", "open", "price"]]] as const) {
      const seen: string[][] = [];
      const plain = fakeRenderer({ count: 0 });
      const renderer = { ...plain, projectFrame: (given: Document, ...rest: [number, number]) => { seen.push(given.manifest.pages[0]!.nodes.map((item) => item.id.value)); return plain.projectFrame!(given, ...rest); } } as unknown as RustRenderer;
      const site = await prepareSite({ document, renderer, ...(includePrivate ? { includePrivate } : {}) });
      expect(site.files.map((file) => file.path)).toEqual(["og-image.png"]);
      expect(seen.length).toBeGreaterThan(0);
      for (const ids of seen) expect(ids).toEqual(expected);
    }
  });

  it("writes a photo without its place, camera and comments, and none that cannot be read to its end", async () => {
    const said = [0xff, 0xfe, 0, 9, ...[..."At home"].map((char) => char.charCodeAt(0))];
    const photo = new Uint8Array([...JPG.subarray(0, 2), ...said, ...JPG.subarray(2)]);
    const document = documentOf([{ id: "p1", name: "Home", image: { asset_ref: "photo" } }], "https://example.com");
    const site = await prepareSite({ document, assets: { photo } });
    expect(site.files.map((file) => [file.path, [...file.bytes]])).toEqual([["og-image.jpg", [...JPG]]]);
    const broken = await prepareSite({ document, assets: { photo: photo.subarray(0, photo.length - 3) } });
    expect(broken.files).toEqual([]);
    expect(notes(broken.diagnostics).map((entry) => entry.message)).toEqual([expect.stringContaining("cannot be taken out")]);
  });

  it("without the engine a frame is not drawn; the note says why and nothing points at a missing file", async () => {
    const document = documentOf([{ id: "p1", name: "Home", path: "index", image: { node_id: parseId("hero") }, nodes: [node("hero", "Hero")] }], "https://example.com");
    const site = await prepareSite({ document });
    expect(site.files).toEqual([]);
    expect(site.imagePaths).toEqual({});
    expect(notes(site.diagnostics).some((entry) => /engine/i.test(entry.message))).toBe(true);
    const html = exportHtml(document, { format: "html", site });
    expect(html.files.find((file) => file.path === "index.html")!.content).not.toContain("og:image");
  });

  it("never draws a private frame or a frame inside a private parent", async () => {
    const parent = node("secret", "Secret", { semantic_role: "private" });
    const child = node("inside", "Inside", { parent_id: parseId("secret") });
    const priv = node("private-frame", "Private frame", { semantic_role: "private" });
    for (const [frameId, nodes] of [["private-frame", [priv]], ["inside", [parent, child]]] as const) {
      const document = documentOf([{ id: "p1", name: "Home", path: "index", image: { node_id: parseId(frameId) }, nodes: [...nodes] }], "https://example.com");
      const calls = { count: 0 };
      const site = await prepareSite({ document, renderer: fakeRenderer(calls) });
      expect(site.files).toEqual([]);
      expect(site.imagePaths).toEqual({});
      expect(calls.count).toBe(0);
      expect(notes(site.diagnostics).some((entry) => /private/i.test(entry.message))).toBe(true);
    }
  });
});
