// 0.5.4: a frame drawn as a social picture has the images of the page, an SVG too, which only a browser can draw.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseId, sha256HexSync, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { drawSvgWith, rasterizeSvgDataUrl } from "../canvas/rendererAssets.ts";
import { buildExportBundle } from "./exportBundle.ts";

const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="M0 0h10v10z"/></svg>');
const SVG_HASH = sha256HexSync(SVG);

const layer = (id: string, extra: Partial<Node>): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 600, height: 300, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  }) as unknown as Node;

const design = (url: string | undefined): Document => {
  const hero = layer("hero", { children: [parseId("logo")] });
  const logo = layer("logo", { kind: "image", parent_id: hero.id, asset_ref: SVG_HASH });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-social-frame"), project_id: parseId("proj"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z", site: { ...(url ? { url } : {}) },
      pages: [{ id: parseId("p1"), name: "Home", nodes: [hero, logo], ordered_root_ids: [hero.id], web: { image: { node_id: hero.id } } }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
};

const session = {
  listAssets: async () => ({ ok: true as const, value: { assets: [{ sha256: SVG_HASH, mimeType: "image/svg+xml", byteSize: SVG.byteLength, width: 10, height: 10, license: null, source: null, bytes: SVG }] } }),
} as never;

/** An engine that notes the pixels it was given, and draws a grey picture. */
function engine(given: string[]): RustRenderer {
  return {
    projectFrame(_document: Document, _width: number, _height: number, options?: { raster?: boolean; region?: { width: number; height: number } }) {
      const box = (id: string) => ({ id, x: 0, y: 0, width: 600, height: 300, painted: true });
      if (options?.raster === false) return { nodes: [box("hero"), box("logo")], diagnostics: [], width: 1, height: 1, rgba: new Uint8Array(4) };
      const width = Math.round(options?.region?.width ?? 1);
      const height = Math.round(options?.region?.height ?? 1);
      return { nodes: [], diagnostics: [], width, height, rgba: new Uint8Array(width * height * 4).fill(180) };
    },
    registerAsset: () => ({ ok: false, error: "not a PNG or JPEG" }),
    registerAssetRgba: (ref: string) => { given.push(ref); return { ok: true }; },
    removeAsset: () => undefined,
    dispose: () => undefined,
  } as unknown as RustRenderer;
}

describe("a frame as the social picture", () => {
  beforeEach(() => drawSvgWith(async () => ({ width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) })));
  afterEach(() => drawSvgWith(rasterizeSvgDataUrl));

  it("is drawn with an SVG image of the design", async () => {
    const given: string[] = [];
    const made = await buildExportBundle(design("https://example.com"), session, async () => engine(given), undefined);
    if (!made.ok) throw new Error(made.detail);
    expect(given).toContain(SVG_HASH);
    expect(made.value.files.map((file) => file.path)).toContain("og-image.png");
    expect(made.value.diagnostics.filter((entry) => entry.ruleId === "SITE_SHARING_NOTE" && entry.severity === "warning")).toEqual([]);
  });

  it("asks for no engine without an address, where no picture can be written", async () => {
    let opened = 0;
    const count = async (): Promise<RustRenderer> => { opened += 1; return engine([]); };
    await buildExportBundle(design(undefined), session, count, undefined);
    const plain = opened;
    opened = 0;
    await buildExportBundle(design("https://example.com"), session, count, undefined);
    expect(opened).toBe(plain + 1);
  });
});
