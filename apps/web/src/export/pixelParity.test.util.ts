/**
 * The engine's own frame (real lh_adapter.wasm) next to the HTML, React and Tailwind exports painted by real
 * headless Chromium, pixel by pixel, for the export-fidelity browser tests.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { BUNDLED_FACES, type Document } from "@layouthero/core";
import { exportHtml, exportReactProject, exportTailwind, reactRootComponentNames, type ExportDiagnostic, type ExportOptions, exportProjectFonts, fontFilePath } from "@layouthero/export";
import { rasterizeAngularFills } from "./angularRaster.ts";
import { compileTailwind } from "./tailwindCompile.test.util.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
export const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fontDir = path.join(repoDir, "benchmarks/native/text/fonts");
const ORIGIN = "http://export.test/";

/** RGBA, row by row, composited over white. */
export type Pixels = Uint8Array;

export interface Painted {
  engine: Pixels;
  /** Codes of the engine's own diagnostics. */
  engineCodes: string[];
  html: Pixels;
  react: Pixels;
  /** Its classes go through `compileTailwind`, not through the Tailwind compiler. */
  tailwind: Pixels;
  htmlDiagnostics: ExportDiagnostic[];
  reactDiagnostics: ExportDiagnostic[];
  tailwindDiagnostics: ExportDiagnostic[];
}

export interface ParityBench {
  paint(document: Document, width: number, height: number, assets?: Record<string, Uint8Array>): Promise<Painted>;
  /** Any page source at the same size, e.g. an `<img>` with an exported SVG file. */
  screenshot(html: string, width: number, height: number): Promise<Pixels>;
  close(): Promise<void>;
}

function overWhite(rgba: Uint8Array): Pixels {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c += 1) out[i + c] = Math.round(rgba[i + c]! * a + 255 * (1 - a));
    out[i + 3] = 255;
  }
  return out;
}

/** The exported React project as a page: its components run through the real react-dom server renderer. */
function reactPage(document: Document, options: Omit<ExportOptions, "format">): { html: string; diagnostics: ExportDiagnostic[] } {
  const project = exportReactProject(document, options);
  const file = (name: string) => project.files.find((f) => f.path === name)!.content;
  const code = file("src/components/Document.tsx")
    .replace(/^import .*$/gm, "")
    .replace(/^export const TokenContext.*$/gm, "")
    .replace(/^export const /gm, "const ");
  const roots = new Function("React", `${code}\nreturn [${reactRootComponentNames(document).join(", ")}];`)(React) as React.FC[];
  const body = roots.map((Root) => renderToStaticMarkup(React.createElement(Root))).join("");
  return {
    html: `<!doctype html><html><head><meta charset="UTF-8"><style>${file("src/styles.css")}</style></head><body><div id="root"><div class="lh-document">${body}</div></div></body></html>`,
    diagnostics: project.diagnostics,
  };
}

export async function openParityBench(): Promise<ParityBench> {
  // Linux moves glyph outlines to whole pixels by the settings of the machine; macOS and the engine draw them as
  // designed. Without that step the comparison judges the export, not the host.
  const browser: Browser = await chromium.launch({ headless: true, args: ["--font-render-hinting=none"] });
  const page: Page = await browser.newPage();
  let html = "";
  let files: Record<string, Uint8Array> = {};
  // Nothing leaves the machine: every request is answered here.
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === ORIGIN) return route.fulfill({ contentType: "text/html", body: html });
    const bytes = url.startsWith(ORIGIN) ? files[url.slice(ORIGIN.length)] : undefined;
    return bytes ? route.fulfill({ body: Buffer.from(bytes) }) : route.abort();
  });
  // The export names the fonts; the page that receives it has to provide the files, or the fonts of this machine are drawn.
  const font = `<style>${BUNDLED_FACES.map(({ family, weight, file }) => `@font-face{font-family:"${family}";font-weight:${weight};src:url("${file}")}`).join("")}</style>`;

  const screenshot = async (source: string, width: number, height: number): Promise<Pixels> => {
    html = source.includes("</head>") ? source.replace("</head>", `${font}</head>`) : source;
    for (const { file } of BUNDLED_FACES) files[file] = fs.readFileSync(path.join(fontDir, file));
    await page.setViewportSize({ width, height });
    await page.goto(ORIGIN, { waitUntil: "load" });
    await page.evaluate(async () => {
      await window.document.fonts.ready;
    });
    const png = (await page.screenshot({ clip: { x: 0, y: 0, width, height } })).toString("base64");
    const rgba = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = Object.assign(window.document.createElement("canvas"), { width: img.width, height: img.height });
      const context = canvas.getContext("2d")!;
      context.drawImage(img, 0, 0);
      const data = context.getImageData(0, 0, img.width, img.height).data;
      let binary = "";
      for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
      return btoa(binary);
    }, png);
    return new Uint8Array(Buffer.from(rgba, "base64"));
  };

  return {
    screenshot,
    async paint(document, width, height, assets = {}) {
      const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      let engine: Pixels;
      let engineCodes: string[];
      const options: Omit<ExportOptions, "format"> = {};
      files = {};
      try {
        for (const [ref, bytes] of Object.entries(assets)) {
          renderer.registerAsset(ref, bytes);
          files[`assets/${ref}`] = bytes;
        }
        // Fonts of the project travel with the export as files of their own, as in the web bundle.
        const own = exportProjectFonts(document).filter((face) => assets[face.sha256]);
        for (const face of own) files[fontFilePath(face)] = assets[face.sha256]!;
        if (own.length > 0) options.projectFonts = own;
        const frame = renderer.projectShapes(document, width, height);
        engine = overWhite(frame.rgba);
        engineCodes = frame.diagnostics.map((d) => d.code);
        // As the web bundle does it: angular gradients CSS cannot draw become PNG files.
        const raster = await rasterizeAngularFills(document, renderer);
        for (const image of raster.files) files[image.path] = image.bytes;
        options.rasterFills = raster.refs;
      } finally {
        renderer.dispose();
      }
      const fromHtml = exportHtml(document, { ...options, format: "html" });
      const fromReact = reactPage(document, options);
      const fromTailwind = exportTailwind(document, options);
      const tailwindFile = (name: string) => fromTailwind.files.find((f) => f.path === name)!.content;
      const tailwindCss = compileTailwind(tailwindFile("tailwind.css"), tailwindFile("index.html"));
      return {
        engine,
        engineCodes,
        html: await screenshot(fromHtml.files.find((f) => f.path.endsWith(".html"))!.content, width, height),
        react: await screenshot(fromReact.html, width, height),
        tailwind: await screenshot(tailwindFile("index.html").replace('<link rel="stylesheet" href="styles.css">', () => `<style>${tailwindCss}</style>`), width, height),
        htmlDiagnostics: fromHtml.diagnostics,
        reactDiagnostics: fromReact.diagnostics,
        tailwindDiagnostics: fromTailwind.diagnostics,
      };
    },
    close: () => browser.close(),
  };
}

/**
 * Pixels ("x,y") that differ by more than `tolerance` in any channel, not counting pixels next to
 * an edge of the reference: the two painters anti-alias edges differently.
 */
export function wrongPixels(reference: Pixels, actual: Pixels, width: number, tolerance: number): string[] {
  const height = reference.length / 4 / width;
  const channel = (x: number, y: number, c: number) => reference[(y * width + x) * 4 + c]!;
  const out: string[] = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      let edge = false;
      let wrong = false;
      for (let c = 0; c < 3; c += 1) {
        const here = channel(x, y, c);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
          if (Math.abs(channel(x + dx, y + dy, c) - here) > 12) edge = true;
        }
        if (Math.abs(actual[(y * width + x) * 4 + c]! - here) > tolerance) wrong = true;
      }
      if (wrong && !edge) out.push(`${x},${y}`);
    }
  }
  return out;
}

/**
 * Pixels that are on in one picture (half intensity or more, per channel) with no such pixel within one
 * pixel around them in the other, or the reverse. Edges count here, so it finds thin shapes (glyphs,
 * strokes) in the wrong place; the half-intensity cut leaves out how each painter smooths an edge.
 */
export function strayPixels(a: Pixels, b: Pixels, width: number): string[] {
  const height = a.length / 4 / width;
  const out = new Set<string>();
  for (const [from, to] of [[a, b], [b, a]] as const) {
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        for (let c = 0; c < 3; c += 1) {
          const on = from[(y * width + x) * 4 + c]! >= 128;
          let found = false;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              if (to[((y + dy) * width + x + dx) * 4 + c]! >= 128 === on) found = true;
            }
          }
          if (!found) out.add(`${x},${y}`);
        }
      }
    }
  }
  return [...out];
}
