/**
 * @vitest-environment node
 */
// V5-F08: guides and layout grids are help for the person who draws. Every way out of the editor gives the same
// bytes with and without them: the code exports, the website, the copied CSS, the looks of a control, every format of
// a picture (the window's, the command line's and the agent's), PDF, the Play view, thumbnails and the picture of a
// page. Only the project file holds them.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DocumentStore, FORMAT_VERSION, PINNED_FONT_ID, computeRequiredFeatures, parseId, readPictureRequest, type Document, type Node, type Operation, type PictureRequest } from "@layouthero/core";
import { exportHtml, exportNodeCss, exportReact, exportReactProject, exportTailwind, pictureFile } from "@layouthero/export";
import type { EncoderName } from "@layouthero/export/src/encoders";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { rasterizeFrame } from "../play/framePreview.ts";
import { node as partNode, screen } from "./controlStates.test.util.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { buildExportBundle } from "./exportBundle.ts";
import { exportPicture } from "./exportPicture.ts";
import { buildPdf } from "./pdf.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const node = (id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const page = parseId("page-1");

function apply(document: Document, ...operations: Operation[]): Document {
  const store = new DocumentStore({ document });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
  const made = store.getDocument();
  // The revision and the time of the last change are not what the person drew.
  return { ...made, manifest: { ...made.manifest, revision: document.manifest.revision, updated_at: document.manifest.updated_at } };
}

const plain = apply(
  {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "Guides",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: page, name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  },
  { kind: "CreateNode", page_id: page, node: node("frame", "frame", null, [0, 0, 160, 120]) },
  { kind: "CreateNode", page_id: page, node: node("box", "rect", "frame", [16, 16, 64, 40], { paint: INK }) },
  { kind: "CreateNode", page_id: page, node: node("words", "text", "frame", [16, 72, 128, 24], { paint: INK, text: { characters: "Guides", font_size: 16, font_id: PINNED_FONT_ID } }) },
  { kind: "CreateExportArea", page_id: page, id: parseId("area"), name: "Area", rect: { x: -20, y: -20, width: 200, height: 160 } },
);

const helped = apply(
  plain,
  { kind: "AddGuide", page_id: page, guide: { id: parseId("g-page"), axis: "x", position: -8, color: { r: 255, g: 0, b: 0, a: 255 } } },
  { kind: "AddGuide", page_id: page, node_id: parseId("frame"), guide: { id: parseId("g-frame"), axis: "y", position: 24, locked: true } },
  { kind: "UpdateNode", id: parseId("frame"), patch: {
    layout_grids: [
      { id: parseId("columns"), kind: "columns", count: 4, margin: 8, gutter: 8, visible: true },
      { id: parseId("rows"), kind: "rows", count: 3, margin: 8, gutter: 8, visible: true },
      { id: parseId("squares"), kind: "square", size: 16, visible: true },
    ],
    baseline_grid: { offset: 4, step: 8, visible: true },
  } },
);

const fromDisk = async (name: EncoderName): Promise<BufferSource> =>
  new Uint8Array(fs.readFileSync(name === "webp"
    ? createRequire(path.join(repoDir, "packages/export/src/encoders.ts")).resolve("@jsquash/webp/codec/enc/webp_enc.wasm")
    : path.join(repoDir, `target/wasm32-unknown-unknown/encoders/lh_encode_${name}.wasm`)));

/** Every format of a picture, with the settings an SVG and a PDF add. */
const PICTURES = {
  png: { format: "png" },
  jpg: { format: "jpg" },
  webp: { format: "webp" },
  avif: { format: "avif" },
  svg: { format: "svg" },
  svgWithSettings: { format: "svg", svg: { layer_ids: true, pictures: false, picture_scale: 3, text: "text" } },
  vectorPdf: { format: "pdf", pdf: { pictures: true, picture_scale: 3 } },
  trimmedOutside: { format: "png", trim: true, outside: true },
} as const;
const SOURCES = { area: { kind: "area", area_id: "area" }, frame: { kind: "layers", layer_ids: ["frame"] } } as const;

function pictureRequest(source: keyof typeof SOURCES, format: keyof typeof PICTURES): PictureRequest {
  const read = readPictureRequest({ page_id: "page-1", source: SOURCES[source], ...PICTURES[format] });
  if (!read.ok) throw new Error(read.message);
  return read.request;
}

/** The pictures of the window, and those of an agent with private layers greyed, as the command line and MCP make them. */
async function pictures(renderer: RustRenderer, document: Document) {
  const out: Record<string, unknown> = {};
  for (const source of Object.keys(SOURCES) as Array<keyof typeof SOURCES>) {
    for (const format of Object.keys(PICTURES) as Array<keyof typeof PICTURES>) {
      const request = pictureRequest(source, format);
      const made = await exportPicture({ document, request, assets: [] }, { renderer, encoders: fromDisk });
      if (!made.ok) throw new Error(`${source} ${format}: ${made.message}`);
      out[`picture ${source} ${format}`] = { ...made, bytes: made.bytes.slice(), ...(made.preview ? { preview: made.preview.slice() } : {}) };
    }
    const agent = await pictureFile({ document, request: pictureRequest(source, "png"), renderer, imageProblem: () => null, withhold: true });
    if (!agent.ok) throw new Error(agent.message);
    out[`agent ${source}`] = agent.bytes.slice();
  }
  return out;
}

/** The files of the website export. The project file is the design itself, so it alone may differ. */
async function website(renderer: RustRenderer, document: Document) {
  const session = { listAssets: async () => ({ ok: true as const, value: { assets: [] } }), loadBrief: async () => ({ ok: true as const, value: null }) };
  // The bundle disposes of the renderer it is given; this one is still needed.
  const kept = async () => ({ ...renderer, projectShapes: renderer.projectShapes.bind(renderer), dispose: () => {} }) as unknown as RustRenderer;
  const made = await buildExportBundle(document, session as never, kept);
  if (!made.ok) throw new Error(made.error);
  const { files, diagnostics, handoffStatus } = made.value;
  return {
    ...Object.fromEntries(files.filter((file) => file.kind !== "lhproj").map((file) => [`website ${file.path}`, file.bytes ? file.bytes.slice() : file.text])),
    websiteDiagnostics: { diagnostics, handoffStatus },
  };
}

/** A button of three looks, whose main layers are frames: with guides and grids when `helps` says so. */
function control(helps: boolean): Document {
  const member = (value: string, red: number) => {
    const id = value.toLowerCase();
    return {
      id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
      nodes: [
        partNode(`${id}-root`, null, [], {
          name: "Root", semantic_role: "button", paint: { kind: "solid", r: red, g: 0, b: 0, a: 255 },
          ...(helps
            ? {
                guides: [{ id: parseId("g"), axis: "x", position: 12 }],
                layout_grids: [{ id: parseId("squares"), kind: "square", size: 8, visible: true }],
                baseline_grid: { offset: 2, step: 6, visible: true },
              }
            : {}),
        } as Partial<Node>),
      ],
    };
  };
  return screen([member("Default", 40), member("Hover", 80), member("Focus", 120)], ["Default", "Hover", "Focus"], { hover: "Hover", focus: "Focus" });
}

/** An export without the moment it was made. */
const undated = <T extends object>(result: T) => ({ ...result, generatedAt: "" });

async function everyOutput(renderer: RustRenderer, document: Document) {
  const png = await exportAreasToPng({ document, pageId: "page-1", scale: 2, renderer, generatedAt: "2026-12-25T00:00:00.000Z" });
  if (!png.ok) throw new Error(png.error);
  const file = png.files[0]!;
  const bytes = file.bytes.slice();
  const pdf = await buildPdf([{ png: bytes, widthPx: 200, heightPx: 160 }]);
  const play = await rasterizeFrame({ document, frameId: "frame", renderer });
  if (!play.ok) throw new Error(play.error);
  // A thumbnail and the picture of a page are the page as the engine projects it.
  const scene = renderer.projectShapes(document, 160, 120);
  return {
    ...(await pictures(renderer, document)),
    ...(await website(renderer, document)),
    css: [...exportNodeCss(document, { format: "html" })],
    html: undated(exportHtml(document, { format: "html" })),
    react: undated(exportReact(document, { format: "react" })),
    reactProject: undated(exportReactProject(document)),
    tailwind: undated(exportTailwind(document)),
    png: bytes,
    warnings: png.warnings,
    pdf,
    play: play.raster.src,
    thumbnail: scene.rgba.slice(),
    diagnostics: scene.diagnostics,
  };
}

describeWasm("guides and grids in what leaves the editor (real renderer)", () => {
  it("change no byte of any export or picture", async () => {
    expect(computeRequiredFeatures(helped)).toContain("guides.1");
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const without = await everyOutput(renderer, plain);
      const withThem = await everyOutput(renderer, helped);
      expect(Object.keys(withThem)).toEqual(Object.keys(without));
      for (const key of Object.keys(without) as Array<keyof typeof without>) expect(withThem[key], key).toEqual(without[key]);
      // The comparison sees a change that is drawn.
      const moved = await everyOutput(renderer, apply(plain, { kind: "SetStyle", id: parseId("box"), paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 } }));
      const drawnOutputs = Object.keys(without).filter((key) => key === "css" || key.startsWith("picture ") || key.startsWith("agent ") || /^website .*\.(html|css|tsx)$/.test(key));
      expect(drawnOutputs.length).toBeGreaterThan(20);
      // The style sheet of the fonts holds no colour of a layer.
      for (const key of ["html", "react", "reactProject", "tailwind", "png", "pdf", "play", "thumbnail", ...drawnOutputs.filter((name) => name.startsWith("picture ") || name.startsWith("agent ") || name === "css")]) {
        expect((moved as Record<string, unknown>)[key], key).not.toEqual((without as Record<string, unknown>)[key]);
      }
      const websiteChanged = drawnOutputs.filter((key) => key.startsWith("website ") && JSON.stringify((moved as Record<string, unknown>)[key]) !== JSON.stringify((without as Record<string, unknown>)[key]));
      expect(websiteChanged).not.toEqual([]);
    } finally {
      renderer.dispose();
    }
  });

  it("change no byte of the looks of a control, or of an instance of it", async () => {
    const plainControl = control(false);
    const helpedControl = control(true);
    expect(computeRequiredFeatures(helpedControl)).toContain("guides.1");
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const outputs = (document: Document) => {
        const scene = renderer.projectShapes(document, 400, 80);
        return {
          html: undated(exportHtml(document, { format: "html" })),
          react: undated(exportReact(document, { format: "react" })),
          tailwind: undated(exportTailwind(document)),
          css: [...exportNodeCss(document, { format: "html" })],
          thumbnail: scene.rgba.slice(),
          diagnostics: scene.diagnostics,
        };
      };
      const without = outputs(plainControl);
      expect(JSON.stringify(without.html)).toContain(":hover");
      expect(outputs(helpedControl)).toEqual(without);
    } finally {
      renderer.dispose();
    }
  });
});
