/**
 * @vitest-environment node
 *
 * K07 stage 3 browser check (real headless Chromium, real lh_adapter.wasm, loopback only): the
 * dirty-rectangle puts of the viewport are flushed after the current task (presentAfterTask), and
 * the pixels that end up on the canvas are exactly the pixels of the engine's frame. The reference
 * is what the viewport presented before this change: the whole frame put in one synchronous
 * `putImageData`. It is compared byte for byte after the first frame and after each edit, at a
 * device pixel ratio of 1 and of 2. Skips with a reason when WASM or Chromium are missing (CI
 * fails instead). Writes nothing tracked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { chromium, type Browser } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let workDir = "";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
};

function rectJson(id: string, x: number, y: number, w: number, h: number, rgb: [number, number, number]) {
  return {
    id,
    kind: "rect",
    name: id,
    parent_id: "canvas",
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0.0 },
    layout: "none",
    size_mode: ["fixed", "fixed"],
    min: [0.0, 0.0],
    max: [10000.0, 10000.0],
    paint: { solid: { r: rgb[0], g: rgb[1], b: rgb[2], a: 255 } },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function fixtureJson(): string {
  const children = [
    rectJson("a", 40, 40, 90, 60, [200, 40, 40]),
    rectJson("b", 260, 120, 70, 70, [40, 160, 60]),
    rectJson("c", 120, 220, 140, 50, [40, 80, 200]),
  ];
  const root = {
    ...rectJson("canvas", 0, 0, 640, 420, [245, 246, 248]),
    kind: "frame",
    parent_id: null,
    children: children.map((c) => c.id),
  };
  return JSON.stringify({
    manifest: {
      format_version: 1,
      document_id: "doc-k07-present",
      project_id: "proj-k07-present",
      title: "K07 present",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: "page-1", name: "One", nodes: [root, ...children], ordered_root_ids: ["canvas"] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  });
}

const MAIN = `
import * as React from "react";
import { createRoot } from "react-dom/client";
import { DocumentStore, fromJson, parseId } from "@layouthero/core";
import ${JSON.stringify(path.join(webDir, "src/index.css"))};
import { loadCanvasRenderer } from ${JSON.stringify(path.join(webDir, "src/canvas/wasmArtifact.ts"))};
import { CanvasViewport } from ${JSON.stringify(path.join(webDir, "src/canvas/CanvasViewport.tsx"))};

// What the viewport was given to paint: the last frame buffer the engine returned.
let lastFrame = null;
let puts = { dirty: 0, dirtyPixels: 0, full: 0 };
const put = CanvasRenderingContext2D.prototype.putImageData;
CanvasRenderingContext2D.prototype.putImageData = function (...args) {
  if (this.canvas.classList.contains("lh-canvas-bitmap")) {
    if (args.length >= 7) { puts.dirty += 1; puts.dirtyPixels += args[5] * args[6]; } else puts.full += 1;
  }
  return put.apply(this, args);
};
// Every assignment of a canvas width/height resets its bitmap (even to the same value).
let resets = 0;
const setAttr = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name, value) {
  if (this instanceof HTMLCanvasElement && this.classList.contains("lh-canvas-bitmap") && (name === "width" || name === "height")) resets += 1;
  return setAttr.call(this, name, value);
};
for (const dim of ["width", "height"]) {
  const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, dim);
  Object.defineProperty(HTMLCanvasElement.prototype, dim, { ...d, set(v) { if (this.classList.contains("lh-canvas-bitmap")) resets += 1; d.set.call(this, v); } });
}
async function loadRenderer(signal) {
  const real = await loadCanvasRenderer(signal);
  return new Proxy(real, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      if (prop === "projectFrame" || prop === "projectFrameWire" || prop === "patchFrame") {
        return (...a) => {
          const scene = value.apply(target, a);
          lastFrame = { rgba: scene.rgba, width: scene.width, height: scene.height };
          return scene;
        };
      }
      return value.bind(target);
    },
  });
}

const frames = (n) => new Promise((resolve) => { let k = 0; const tick = () => (++k >= n ? setTimeout(resolve, 0) : requestAnimationFrame(tick)); requestAnimationFrame(tick); });

function Boot() {
  const [store, setStore] = React.useState(null);
  const [doc, setDoc] = React.useState(null);
  React.useEffect(() => {
    fetch("/doc.json").then((r) => r.text()).then((text) => {
      const s = new DocumentStore({ document: fromJson(text) });
      setStore(s);
      setDoc(s.getDocument());
      window.__present = {
        edit(nodeId, geometry) {
          const document = s.getDocument();
          const node = document.manifest.pages[0].nodes.find((n) => n.id.value === nodeId);
          const result = s.applyBatch({
            expected_revision: document.manifest.revision,
            operations: [{ kind: "UpdateNode", id: node.id, patch: { geometry: { ...node.geometry, ...geometry } } }],
          });
          if (!result.ok) throw new Error(JSON.stringify(result));
          setDoc(s.getDocument());
        },
        async compare() {
          await frames(3);
          const canvas = document.querySelector(".lh-canvas-bitmap");
          if (!canvas || !lastFrame) return { ready: false };
          const ctx = canvas.getContext("2d");
          const shown = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          // The pre-change presentation: the whole frame, one synchronous put, onto a fresh canvas.
          const ref = document.createElement("canvas");
          ref.width = lastFrame.width; ref.height = lastFrame.height;
          const rctx = ref.getContext("2d", { willReadFrequently: true });
          const image = rctx.createImageData(lastFrame.width, lastFrame.height);
          image.data.set(lastFrame.rgba);
          rctx.putImageData(image, 0, 0);
          const want = rctx.getImageData(0, 0, ref.width, ref.height).data;
          let first = -1, nonBlank = 0, firstSize = 0;
          const sameSize = canvas.width === ref.width && canvas.height === ref.height && shown.length === want.length;
          if (sameSize) for (let i = 0; i < shown.length; i += 4) {
            if (first < 0 && (shown[i] !== want[i] || shown[i + 1] !== want[i + 1] || shown[i + 2] !== want[i + 2] || shown[i + 3] !== want[i + 3])) first = i >> 2;
            if (shown[i + 3] !== 0) nonBlank += 1;
          }
          return { ready: true, dpr: window.devicePixelRatio, same: sameSize && first === -1, sameSize, firstDiff: first, nonBlank, width: canvas.width, height: canvas.height, puts: { ...puts }, resets };
        },
      };
    });
  }, []);
  if (!doc) return null;
  return (
    <div className="lh-shell">
      <style>{".lh-canvas-view{flex:0 0 auto!important;height:600px!important;}"}</style>
      <main className="lh-main"><div className="lh-route">
        <CanvasViewport
          document={doc}
          pageId="page-1"
          tool="select"
          onToolChange={() => undefined}
          selection={[]}
          onSelectionChange={() => undefined}
          onCommand={() => { throw new Error("no command expected"); }}
          loadRenderer={loadRenderer}
        />
      </div></main>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<Boot />);
`;

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "k07-present-"));
    const dist = path.join(workDir, "dist");
    fs.writeFileSync(
      path.join(workDir, "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>`,
    );
    fs.writeFileSync(path.join(workDir, "main.tsx"), MAIN);
    await build({
      root: workDir,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins: [react()],
      resolve: {
        alias: {
          react: path.join(webDir, "node_modules/react"),
          "react-dom/client": path.join(webDir, "node_modules/react-dom/client"),
          "react-dom": path.join(webDir, "node_modules/react-dom"),
          "@layouthero/core": path.join(repoDir, "packages/core/src/index.ts"),
          "@layouthero/renderer": path.join(repoDir, "packages/renderer/src/index.ts"),
        },
      },
      build: { outDir: dist, emptyOutDir: true, minify: false, target: "es2023" },
    });
    fs.copyFileSync(wasmPath, path.join(dist, "lh_adapter.wasm"));
    fs.writeFileSync(path.join(dist, "doc.json"), fixtureJson());
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      const file = path.join(dist, requested === "/" ? "index.html" : requested);
      if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

type Report = {
  ready: boolean;
  dpr?: number;
  same?: boolean;
  firstDiff?: number;
  nonBlank?: number;
  width?: number;
  height?: number;
  puts?: { dirty: number; dirtyPixels: number; full: number };
  resets?: number;
};

for (const dpr of [1, 2]) {
  describe(`K07 browser: presented canvas pixels, device pixel ratio ${dpr}`, () => {
    it("equal the engine frame after the first paint and after each dirty-rectangle update", async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
        return;
      }
      const context = await browser!.newContext({ locale: "pl-PL", viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr });
      const page = await context.newPage();
      try {
        await page.goto(`${base}/`);
        await page.waitForFunction(() => {
          const c = document.querySelector<HTMLCanvasElement>(".lh-canvas-bitmap");
          return !!c && c.width > 0 && !!(window as unknown as { __present?: unknown }).__present;
        });
        const compare = async (): Promise<Report> => {
          let report: Report = { ready: false };
          for (let attempt = 0; attempt < 40; attempt += 1) {
            report = (await page.evaluate(() =>
              (window as unknown as { __present: { compare: () => Promise<unknown> } }).__present.compare(),
            )) as Report;
            if (report.ready && report.same) return report;
            await page.waitForTimeout(50);
          }
          // Not equal after 2 s: hand the last report back, the caller's assertions show why.
          expect(report.ready, "the viewport never painted a frame").toBe(true);
          return report;
        };
        const edit = (id: string, geometry: Record<string, number>) =>
          page.evaluate(
            ([nodeId, geo]) =>
              (window as unknown as { __present: { edit: (id: string, g: unknown) => void } }).__present.edit(nodeId as string, geo),
            [id, geometry] as const,
          );

        const first = await compare();
        expect(first.dpr).toBe(dpr);
        expect(first.same, `first differing pixel ${first.firstDiff}`).toBe(true);
        expect(first.firstDiff).toBe(-1);
        const fullAfterFirst = first.puts!.full;
        const resetsAfterFirst = first.resets!;

        let lastDirty = first.puts!.dirty;
        for (const [id, geometry] of [
          ["a", { x: 73.4, y: 51.7 }],
          ["b", { x: 300, y: 160 }],
          ["a", { x: 40, y: 40, width: 120 }],
          ["c", { y: 260 }],
        ] as const) {
          await edit(id, geometry);
          const report = await compare();
          expect(report.same, `after moving ${id}: first differing pixel ${report.firstDiff}`).toBe(true);
          expect(report.firstDiff).toBe(-1);
          // The edit went through the dirty-rectangle path: a rect put, no whole-bitmap put.
          expect(report.puts!.dirty, `dirty puts after ${id}`).toBeGreaterThan(lastDirty);
          expect(report.puts!.full).toBe(fullAfterFirst);
          // The canvas size attributes were not assigned again: that would have blanked the bitmap.
          expect(report.resets, `canvas bitmap resets after ${id}`).toBe(resetsAfterFirst);
          lastDirty = report.puts!.dirty;
        }
        // The dirty rectangles were small next to the bitmap.
        const final = await compare();
        expect(final.puts!.dirtyPixels).toBeLessThan((final.width ?? 0) * (final.height ?? 0));
      } finally {
        await context.close();
      }
    }, 180_000);
  });
}
