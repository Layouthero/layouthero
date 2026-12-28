// @vitest-environment node
// V5-F14: a control with looks (0.3.8) at rest, as an SVG beside the engine's picture. At rest a control shows
// the look it stands on: the file paints that one as the engine does, and holds no word of any other look.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { readPictureRequest, type Document, type PictureRequest } from "@layouthero/core";
import { drawPicture, pictureFile } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { page as control, STATES, VALUES, widthCase } from "./controlStates.test.util.ts";
import { measure } from "./svgMeasure.test.util.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const engine = process.env.LH_ENGINE === "firefox" ? firefox : process.env.LH_ENGINE === "webkit" ? webkit : chromium;
const ready = fs.existsSync(wasmPath) || process.env.CI;

/** The words of the shared designs have no paint, so nothing of them would be drawn; here they are white. */
const inked = (document: Document): Document => ({
  ...document,
  components: document.components.map((component) => ({ ...component, nodes: component.nodes.map((node) => (node.kind === "text" ? { ...node, paint: { kind: "solid" as const, r: 255, g: 255, b: 255, a: 255 } } : node)) })),
});

const designs: { name: string; document: () => Document; layer: string; said: string; unsaid: string[] }[] = [
  ...VALUES.flatMap((standing) =>
    (["button", "link"] as const).map((role) => ({
      name: `a ${role} that stands on ${standing}`,
      document: () => control(STATES, standing, role),
      layer: "one",
      said: `Words ${standing}`,
      unsaid: VALUES.filter((value) => value !== standing).map((value) => `Words ${value}`),
    })),
  ),
  // A look with other padding in a width range, and strokes that only one look has.
  { name: "a control with a look per width, on a screen", document: widthCase, layer: "screen", said: "Buy", unsaid: [] },
];

(ready ? describe : describe.skip)("an SVG of a control at rest shows what the engine's picture shows", () => {
  let browser: Browser;
  let page: Page;
  let renderer: RustRenderer;

  beforeAll(async () => {
    browser = await engine.launch({ headless: true });
    page = await browser.newPage();
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }, 180_000);
  afterAll(async () => {
    renderer?.dispose();
    await browser?.close();
  });

  const made = async (document: Document, layer: string, scale: number, text: "outlines" | "text" = "outlines") => {
    const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: [layer] }, format: "svg", size: { by: "scale", value: scale }, outside: false, svg: { text } });
    if (!read.ok) throw new Error(read.message);
    const input = { document, renderer, imageProblem: () => null };
    const file = await pictureFile({ ...input, request: read.request });
    if (!file.ok) throw new Error(file.message);
    const { svg: _settings, ...settings } = read.request;
    const drawn = await drawPicture({ ...input, request: { ...settings, format: "png" } as PictureRequest });
    if (!drawn.ok) throw new Error(drawn.message);
    expect([file.width, file.height]).toEqual([drawn.width, drawn.height]);
    return { svg: new TextDecoder().decode(file.bytes), rgba: drawn.rgba, width: drawn.width, height: drawn.height };
  };

  it.each(designs)("$name", { timeout: 120_000 }, async ({ document: build, layer, said, unsaid }) => {
    const document = inked(build());
    for (const scale of [1, 2]) {
      const { svg, rgba, width, height } = await made(document, layer, scale);
      const { inside, far } = await measure(page, svg, rgba, width, height);
      expect.soft(inside, `${scale}x inside`).toBeLessThanOrEqual(6);
      expect.soft(far, `${scale}x far, %`).toBeLessThanOrEqual(0.5);
    }
    // The words as text: those of the shown look, none of another.
    const { svg } = await made(document, layer, 1, "text");
    const words = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((found) => found[1]).join(" ");
    expect(words).toBe(said);
    for (const other of unsaid) expect(svg).not.toContain(other);
  });

  // The comparison tells the looks apart: the file of one does not fit the picture of another.
  it("does not take one look for another", { timeout: 120_000 }, async () => {
    const shown = await made(inked(control(STATES, "Default", "button")), "one", 1);
    const other = await made(inked(control(STATES, "Hover", "button")), "one", 1);
    const { inside } = await measure(page, shown.svg, other.rgba, Math.min(shown.width, other.width), Math.min(shown.height, other.height));
    expect(inside).toBeGreaterThan(6);
  });
});
