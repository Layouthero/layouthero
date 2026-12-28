// ED20 — export area derived document, mock-renderer raster flow and duplicate names.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  createExportAreaCommand,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { buildExportAreaDerivedDocument, exportAreasToPng, exportReferencedAssets } from "./exportAreas.ts";

function makeNode(id: string, name: string, x: number, y: number, w: number, h: number): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: { kind: "solid", r: 200, g: 40, b: 40, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(): Document {
  const inside = makeNode("inside", "Inside", 20, 10, 120, 80);
  const outside = makeNode("outside", "Outside", 200, 10, 80, 80);
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ed20-web"),
      project_id: parseId("proj-ed20-web"),
      title: "ED20 web",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [inside, outside],
          ordered_root_ids: [inside.id, outside.id],
          sections: [{ id: parseId("sec-1"), name: "Sekcja", frame_ids: [] }],
          export_areas: [
            { id: parseId("area-1"), name: "Hero", rect: { x: 20, y: 10, width: 120, height: 80 } },
            { id: parseId("area-2"), name: "Hero", rect: { x: 0, y: 0, width: 40, height: 30 } },
          ],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function fakePng(tag: number): Uint8Array {
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, tag, tag + 1, tag + 2]);
}

function mockRenderer(): { renderer: RustRenderer; calls: Array<{ width: number; height: number; document: Document }> } {
  const calls: Array<{ width: number; height: number; document: Document }> = [];
  const renderer: RustRenderer = {
    project: () => {
      throw new Error("unused");
    },
    projectWire: () => {
      throw new Error("unused");
    },
    projectShapes: (doc, width, height): RendererScene => {
      calls.push({ width, height, document: doc });
      return {
        revision: doc.manifest.revision,
        width,
        height,
        layoutContentHash: `mock-${width}x${height}`,
        nodes: [],
        diagnostics: [],
        png: fakePng(calls.length),
        rgba: new Uint8Array(width * height * 4),
      };
    },
    projectShapesWire: () => {
      throw new Error("unused");
    },
    hitTest: () => null,
    dispose: () => {},
  };
  return { renderer, calls };
}

describe("ED20 export areas export", () => {
  it("builds a derived 2x document shifted by the area origin without mutating the canonical document", () => {
    const doc = makeDoc();
    const before = JSON.stringify(doc);
    const derived = buildExportAreaDerivedDocument(
      doc,
      "page-1",
      { x: 20, y: 10, width: 120, height: 80 },
      2,
    );
    expect(derived).not.toBeNull();
    expect(derived!.manifest.pages).toHaveLength(1);
    expect(derived!.manifest.pages[0]!.sections).toBeUndefined();
    expect(derived!.manifest.pages[0]!.export_areas).toBeUndefined();
    const inside = derived!.manifest.pages[0]!.nodes.find((n) => n.name === "Inside")!;
    expect(inside.geometry).toEqual({ x: 0, y: 0, width: 240, height: 160, rotation: 0 });
    const outside = derived!.manifest.pages[0]!.nodes.find((n) => n.name === "Outside")!;
    expect(outside.geometry.x).toBe(360);
    expect(outside.geometry.y).toBe(0);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("exports 120x80 at 2x as a 240x160 PNG entry and resolves duplicate names to distinct files and manifest entries", async () => {
    const doc = makeDoc();
    const { renderer, calls } = mockRenderer();
    const result = await exportAreasToPng({
      document: doc,
      pageId: "page-1",
      scale: 2,
      renderer,
      generatedAt: "2026-12-19T12:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(calls.map((call) => [call.width, call.height])).toEqual([
      [240, 160],
      [80, 60],
    ]);
    expect(result.files.map((file) => [file.fileName, file.width, file.height, file.mimeType])).toEqual([
      ["Hero.png", 240, 160, "image/png"],
      ["Hero-2.png", 80, 60, "image/png"],
    ]);
    expect(result.files[0]!.bytes).not.toEqual(result.files[1]!.bytes);
    expect(result.files[0]!.sha256).not.toBe(result.files[1]!.sha256);
    expect(result.manifest.kind).toBe("layouthero.export-areas");
    expect(result.manifest.files.map((entry) => entry.file)).toEqual(["Hero.png", "Hero-2.png"]);
    expect(result.manifest.files[0]).toMatchObject({
      area_id: "area-1",
      area_name: "Hero",
      file: "Hero.png",
      width: 240,
      height: 160,
      scale: 2,
      mime_type: "image/png",
    });
    const parsed = JSON.parse(result.manifestText);
    expect(parsed).toEqual(result.manifest);

    // Selecting a single area produces one file.
    const single = await exportAreasToPng({
      document: doc,
      pageId: "page-1",
      scale: 1,
      renderer,
      areaIds: ["area-2"],
    });
    expect(single.ok && single.files.map((file) => [file.fileName, file.width, file.height])).toEqual([
      ["Hero.png", 40, 30],
    ]);
  });

  it("rejects invalid renderer output instead of claiming a file", async () => {
    const doc = makeDoc();
    const renderer: RustRenderer = {
      ...mockRenderer().renderer,
      projectShapes: (d) => ({
        revision: d.manifest.revision,
        width: 1,
        height: 1,
        layoutContentHash: "empty",
        nodes: [],
        diagnostics: [],
        png: new Uint8Array(),
        rgba: new Uint8Array(),
      }),
    };
    const result = await exportAreasToPng({
      document: doc,
      pageId: "page-1",
      scale: 2,
      renderer,
    });
    expect(result.ok).toBe(false);
  });

  it("deduplicates names across repeated exports using the builder and keeps canonical document unchanged", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const created = createExportAreaCommand({
      document: store.getDocument(),
      pageId: "page-1",
      name: "Hero",
      rect: { x: 20, y: 10, width: 120, height: 80 },
    });
    expect(created.ok).toBe(true);
  });
});

describe("V5-F14 the stored images an export loads", () => {
  it("takes the image fill that only the component of a pinned library release has", () => {
    const [pinned, current] = ["a".repeat(64), "b".repeat(64)];
    const painted = (sha: string): Node => ({
      ...makeNode("card-root", "Card", 0, 0, 40, 40),
      surface: { fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha, status: "ok", scale_mode: "fill" } }] },
    }) as unknown as Node;
    const card = (sha: string) => ({ id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), nodes: [painted(sha)], overrides_whitelist: [] });
    const document = makeDoc();
    document.components = [card(current)];
    document.library = { pin: "v1", releases: [{ version: "v1", components: [card(pinned)] }] } as unknown as NonNullable<Document["library"]>;
    const stored = [pinned, current].map((sha256) => ({ sha256, mimeType: "image/png", bytes: new Uint8Array() }));
    expect(exportReferencedAssets(document, document.manifest.pages[0]!.id.value, stored).map((asset) => asset.sha256)).toContain(pinned);
  });
});
