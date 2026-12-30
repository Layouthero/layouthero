/**
 * Exported HTML boxes (real Chromium) next to the engine's boxes (real lh_adapter.wasm), for the
 * export-fidelity browser tests. Boxes are relative to the root frame.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright";
import { BUNDLED_FACES, fromJson, parseId, toJson, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
export const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

export type Box = { x: number; y: number; width: number; height: number };

export function boxNode(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length > 0 || parent === null ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000],
    paint: { kind: "solid", r: 20, g: 80, b: 160, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

/** One page, one root (`nodes[0]`), through the wire form the engine reads. */
export function boxDocument(nodes: Node[]): Document {
  return fromJson(
    toJson({
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("prj"), title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
        pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [nodes[0]!.id] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    } as unknown as Document),
  );
}

export async function exportAndEngineBoxes(
  browser: Browser,
  document: Document,
  /** Window and engine width; without it the root's authored width (a fixed root). */
  viewportWidth?: number,
): Promise<{ exported: Record<string, Box>; engine: Record<string, Box> }> {
  const root = document.manifest.pages[0]!.nodes[0]!;
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  const engine: Record<string, Box> = {};
  try {
    const scene = renderer.projectShapes(document, viewportWidth ?? root.geometry.width, root.geometry.height);
    const origin = scene.nodes.find((n) => n.id === root.id.value)!;
    for (const n of scene.nodes) engine[n.id] = { x: n.x - origin.x, y: n.y - origin.y, width: n.width, height: n.height };
  } finally {
    renderer.dispose();
  }
  const html = exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".html"))!.content;
  // The texts are drawn with the bundled faces; without their files the browser draws a
  // fallback face and a baseline case compares two different fonts. Data URIs, since a
  // `setContent` page has no origin for relative font files to resolve against.
  const fontCss = `<style>${BUNDLED_FACES.map(({ family, weight, file }) => {
    const data = fs.readFileSync(path.join(repoDir, "benchmarks/native/text/fonts", file)).toString("base64");
    return `@font-face{font-family:"${family}";font-weight:${weight};src:url("data:font/ttf;base64,${data}") format("truetype")}`;
  }).join("")}</style>`;
  const context = await browser.newContext({ viewport: { width: viewportWidth ?? 1200, height: 900 } });
  try {
    const page = await context.newPage();
    // A style before the doctype puts the page in quirks mode, and a hug text is then 0 px high.
    await page.setContent(html.replace("</head>", `<style>body{margin:0}</style>${fontCss}</head>`));
    const exported = await page.evaluate(
      async ({ ids, rootId }) => {
        // Text boxes are laid out with the pinned faces; measuring before they load
        // compares the engine against a fallback face instead.
        await window.document.fonts.ready;
        const rect = (id: string) => window.document.querySelector(`.lh-${id}`)!.getBoundingClientRect();
        const origin = rect(rootId);
        return Object.fromEntries(
          ids.map((id) => {
            const r = rect(id);
            return [id, { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height }];
          }),
        );
      },
      { ids: Object.keys(engine), rootId: root.id.value },
    );
    return { exported, engine };
  } finally {
    await context.close();
  }
}
