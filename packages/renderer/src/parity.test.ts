import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import { GEOMETRY_TOLERANCE_CSS_PX, openRustRenderer, type RendererScene } from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const binPath = path.join(repo, "target/release/lh-adapter");
const fixturePath = path.join(repo, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const expectedPath = path.join(repo, "benchmarks/native/adapter/fixtures/m1-04-rects.expected.json");
// Committed M1-04 evidence is regenerated only on request (M1_04_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.M1_04_WRITE === "1"
    ? path.join(repo, "docs/production-plan/evidence/M1-04")
    : path.join(os.tmpdir(), "layouthero-m1-04");

interface ExpectedFile {
  geometryToleranceCssPx: number;
  visualCriterion: string;
  width: number;
  height: number;
  revision: number;
  nodes: Array<{ id: string; kind: string; x: number; y: number; width: number; height: number; painted: boolean }>;
  diagnostics: Array<{ code: string; nodeId: string | null }>;
  hit: Array<{ x: number; y: number; id: string | null }>;
  samples: Array<{ x: number; y: number; rgba: number[] }>;
}

interface NativeScene {
  revision: number;
  width: number;
  height: number;
  layoutContentHash: string;
  nodes: ExpectedFile["nodes"];
  diagnostics: Array<{ code: string; nodeId: string | null; message: string }>;
  pngBase64: string;
  rgbaBase64: string;
}

const required = process.env.M1_04_PARITY === "1";
const artifactsReady = fs.existsSync(wasmPath) && fs.existsSync(binPath);

describe("M1-04 contract", () => {
  it("publishes a 0.5 CSS px geometry tolerance", () => {
    const expected = JSON.parse(fs.readFileSync(expectedPath, "utf8")) as ExpectedFile;
    expect(expected.geometryToleranceCssPx).toBe(GEOMETRY_TOLERANCE_CSS_PX);
    expect(expected.geometryToleranceCssPx).toBe(0.5);
    expect(expected.visualCriterion.length).toBeGreaterThan(40);
  });
});

const parity = required || artifactsReady || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

parity("native and wasm rectangle parity", () => {
  it("renders one fixture in headless native, node wasm and production-bundled browser wasm", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    const expected = JSON.parse(fs.readFileSync(expectedPath, "utf8")) as ExpectedFile;
    const wire = fs.readFileSync(fixturePath, "utf8");
    const document = fromJson(wire);
    fs.mkdirSync(evidenceDir, { recursive: true });
    const wirePath = path.join(evidenceDir, "wire.json");
    fs.writeFileSync(wirePath, wire);

    const nativePng = path.join(evidenceDir, "native.png");
    const nativeRgba = path.join(evidenceDir, "native.rgba");
    const nativeScenePath = path.join(evidenceDir, "native-scene.json");
    const nativeStarted = performance.now();
    const nativeRun = spawnSync(
      binPath,
      [
        "project",
        "--document",
        wirePath,
        "--width",
        String(expected.width),
        "--height",
        String(expected.height),
        "--png",
        nativePng,
        "--rgba",
        nativeRgba,
        "--scene",
        nativeScenePath,
      ],
      { encoding: "utf8" },
    );
    const nativeMs = performance.now() - nativeStarted;
    expect(nativeRun.status, nativeRun.stderr).toBe(0);
    const nativeScene = JSON.parse(fs.readFileSync(nativeScenePath, "utf8")) as NativeScene;
    const nativePixels = fs.readFileSync(nativeRgba);
    const nativePngBytes = fs.readFileSync(nativePng);

    // Node WASM via the exact exported TS API (no globalThis.LayoutHeroAbi, no Buffer).
    expect((globalThis as { LayoutHeroAbi?: unknown }).LayoutHeroAbi).toBeUndefined();
    const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const wasmStarted = performance.now();
    const wasmScene = renderer.project(document, expected.width, expected.height);
    const wasmMs = performance.now() - wasmStarted;
    for (const hit of expected.hit) {
      expect(renderer.hitTest(hit.x, hit.y)).toBe(hit.id);
    }
    renderer.dispose();
    expect(() => renderer.project(document, expected.width, expected.height)).toThrow(/disposed/);

    // Browser WASM via Vite production bundle importing @layouthero/renderer directly.
    const browser = await renderInBrowser(wire, expected);
    try {
      assertScene(nativeScene, expected);
      assertScene(sceneFromRenderer(wasmScene), expected);
      assertScene(sceneFromRenderer(browser.scene), expected);
      expect(wasmScene.layoutContentHash).toBe(nativeScene.layoutContentHash);
      expect(browser.scene.layoutContentHash).toBe(nativeScene.layoutContentHash);

      const wasmRgba = Buffer.from(wasmScene.rgba);
      const browserRgba = Buffer.from(browser.scene.rgba);
      const maxChannel = Math.max(
        maxChannelDelta(nativePixels, wasmRgba),
        maxChannelDelta(nativePixels, browserRgba),
      );
      const geometryDelta = Math.max(
        maxGeometryDelta(nativeScene.nodes, wasmScene.nodes),
        maxGeometryDelta(nativeScene.nodes, browser.scene.nodes),
      );
      expect(geometryDelta).toBeLessThanOrEqual(expected.geometryToleranceCssPx);
      expect(maxChannel).toBe(0);
      expect(Buffer.from(wasmScene.png)).toEqual(nativePngBytes);
      expect(Buffer.from(browser.scene.png)).toEqual(nativePngBytes);
      fs.writeFileSync(path.join(evidenceDir, "browser.png"), browser.scene.png);
      fs.writeFileSync(path.join(evidenceDir, "node-wasm.png"), wasmScene.png);

      const parityReport = {
        geometryToleranceCssPx: expected.geometryToleranceCssPx,
        visualCriterion: expected.visualCriterion,
        maxAbsGeometryDeltaCssPx: geometryDelta,
        maxAbsChannelDelta: maxChannel,
        pngByteIdentical: true,
        revision: nativeScene.revision,
        layoutContentHash: nativeScene.layoutContentHash,
        nativeMs: Number(nativeMs.toFixed(3)),
        wasmNodeMs: Number(wasmMs.toFixed(3)),
        browserMs: Number(browser.elapsedMs.toFixed(3)),
        chromium: browser.chromium,
        sandboxFallback: browser.sandboxFallback,
        browserBundleBytes: browser.bundleBytes,
        surface: { width: expected.width, height: expected.height, dpr: 1 },
      };
      fs.writeFileSync(path.join(evidenceDir, "parity.json"), `${JSON.stringify(parityReport, null, 2)}\n`);
    } finally {
      await browser.close();
    }
  });
});

const ellipseFixturePath = path.join(repo, "benchmarks/native/adapter/fixtures/m1-09-ellipse.json");
const ellipseExpectedPath = path.join(repo, "benchmarks/native/adapter/fixtures/m1-09-ellipse.expected.json");
// Committed M1-09 evidence is regenerated only on request (M1_09_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const ellipseEvidenceDir =
  process.env.M1_09_WRITE === "1"
    ? path.join(repo, "docs/production-plan/evidence/M1-09")
    : path.join(os.tmpdir(), "layouthero-m1-09");

parity("native and wasm ellipse parity", () => {
  it("renders the M1-09 ellipse fixture in headless native, node wasm and production-bundled browser wasm", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    const expected = JSON.parse(fs.readFileSync(ellipseExpectedPath, "utf8")) as ExpectedFile;
    const wire = fs.readFileSync(ellipseFixturePath, "utf8");
    const document = fromJson(wire);
    fs.mkdirSync(ellipseEvidenceDir, { recursive: true });
    const wirePath = path.join(ellipseEvidenceDir, "wire.json");
    fs.writeFileSync(wirePath, wire);

    const nativePng = path.join(ellipseEvidenceDir, "native.png");
    const nativeRgba = path.join(ellipseEvidenceDir, "native.rgba");
    const nativeScenePath = path.join(ellipseEvidenceDir, "native-scene.json");
    const nativeRun = spawnSync(
      binPath,
      [
        "project",
        "--document",
        wirePath,
        "--width",
        String(expected.width),
        "--height",
        String(expected.height),
        "--profile",
        "shapes",
        "--png",
        nativePng,
        "--rgba",
        nativeRgba,
        "--scene",
        nativeScenePath,
      ],
      { encoding: "utf8" },
    );
    expect(nativeRun.status, nativeRun.stderr).toBe(0);
    const nativeScene = JSON.parse(fs.readFileSync(nativeScenePath, "utf8")) as NativeScene;
    const nativePixels = fs.readFileSync(nativeRgba);
    const nativePngBytes = fs.readFileSync(nativePng);

    const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const wasmScene = renderer.projectShapes(document, expected.width, expected.height);
    for (const hit of expected.hit) {
      expect(renderer.hitTest(hit.x, hit.y)).toBe(hit.id);
    }
    renderer.dispose();

    const browser = await renderInBrowser(wire, expected, "shapes");
    try {
      assertScene(nativeScene, expected);
      assertScene(sceneFromRenderer(wasmScene), expected);
      assertScene(sceneFromRenderer(browser.scene), expected);
      expect(wasmScene.layoutContentHash).toBe(nativeScene.layoutContentHash);
      expect(browser.scene.layoutContentHash).toBe(nativeScene.layoutContentHash);
      const maxChannel = Math.max(
        maxChannelDelta(nativePixels, Buffer.from(wasmScene.rgba)),
        maxChannelDelta(nativePixels, Buffer.from(browser.scene.rgba)),
      );
      expect(maxChannel).toBe(0);
      expect(Buffer.from(wasmScene.png)).toEqual(nativePngBytes);
      expect(Buffer.from(browser.scene.png)).toEqual(nativePngBytes);
      fs.writeFileSync(path.join(ellipseEvidenceDir, "browser.png"), browser.scene.png);
      fs.writeFileSync(path.join(ellipseEvidenceDir, "node-wasm.png"), wasmScene.png);
      fs.writeFileSync(
        path.join(ellipseEvidenceDir, "parity.json"),
        `${JSON.stringify({ maxAbsChannelDelta: maxChannel, pngByteIdentical: true, revision: nativeScene.revision, layoutContentHash: nativeScene.layoutContentHash, chromium: browser.chromium }, null, 2)}\n`,
      );
    } finally {
      await browser.close();
    }
  });
});

const textFixturePath = path.join(repo, "benchmarks/native/adapter/fixtures/m1-09-text.json");
const c104FixturePath = path.join(repo, "benchmarks/native/adapter/fixtures/c1-04-text-shapes.json");
const c104ExpectedPath = path.join(repo, "benchmarks/native/adapter/fixtures/c1-04-text-shapes.expected.json");
// Committed C1-04 evidence is regenerated only on request (C1_04_WRITE=1); a normal run writes to a temp dir.
const c104EvidenceDir =
  process.env.C1_04_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C1-04")
    : path.join(os.tmpdir(), "layouthero-c1-04");

parity("native and wasm text parity (M1-09 and C1-04)", () => {
  it("renders M1-09 text fixture identically in native, node wasm and browser wasm", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    const wire = fs.readFileSync(textFixturePath, "utf8");
    const document = fromJson(wire);
    const width = 96;
    const height = 64;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-m109-text-"));
    try {
      const wirePath = path.join(tmpDir, "wire.json");
      const nativePng = path.join(tmpDir, "native.png");
      const nativeRgba = path.join(tmpDir, "native.rgba");
      const nativeScenePath = path.join(tmpDir, "native-scene.json");
      fs.writeFileSync(wirePath, wire);

      const nativeRun = spawnSync(
        binPath,
        [
          "project",
          "--document",
          wirePath,
          "--width",
          String(width),
          "--height",
          String(height),
          "--profile",
          "shapes",
          "--png",
          nativePng,
          "--rgba",
          nativeRgba,
          "--scene",
          nativeScenePath,
        ],
        { encoding: "utf8" },
      );
      expect(nativeRun.status, nativeRun.stderr).toBe(0);
      const nativeScene = JSON.parse(fs.readFileSync(nativeScenePath, "utf8")) as NativeScene;
      const nativePixels = fs.readFileSync(nativeRgba);
      const nativePngBytes = fs.readFileSync(nativePng);

      const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      const wasmScene = renderer.projectShapes(document, width, height);
      const wasmHitLetter = renderer.hitTest(32, 32);
      renderer.dispose();
      expect(wasmHitLetter).toBe("letter");

      const browser = await renderInBrowser(
        wire,
        { width, height, hit: [{ x: 32, y: 32, id: "letter" }] },
        "shapes",
      );
      try {
        expect(wasmScene.layoutContentHash).toBe(nativeScene.layoutContentHash);
        expect(browser.scene.layoutContentHash).toBe(nativeScene.layoutContentHash);
        expect(wasmScene.nodes).toEqual(nativeScene.nodes);
        expect(browser.scene.nodes).toEqual(nativeScene.nodes);
        expect(wasmScene.diagnostics).toEqual(nativeScene.diagnostics);
        expect(browser.scene.diagnostics).toEqual(nativeScene.diagnostics);
        expect(maxChannelDelta(nativePixels, Buffer.from(wasmScene.rgba))).toBe(0);
        expect(maxChannelDelta(nativePixels, Buffer.from(browser.scene.rgba))).toBe(0);
        expect(Buffer.from(wasmScene.png)).toEqual(nativePngBytes);
        expect(Buffer.from(browser.scene.png)).toEqual(nativePngBytes);
      } finally {
        await browser.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verifies C1-04 Polish, RTL/.notdef, clipping, diagnostics and shapes parity across native, node wasm and browser wasm", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    const expected = JSON.parse(fs.readFileSync(c104ExpectedPath, "utf8")) as ExpectedFile;
    const wire = fs.readFileSync(c104FixturePath, "utf8");
    const document = fromJson(wire);
    fs.mkdirSync(c104EvidenceDir, { recursive: true });
    const wirePath = path.join(c104EvidenceDir, "wire.json");
    fs.writeFileSync(wirePath, wire);

    const nativePng = path.join(c104EvidenceDir, "native.png");
    const nativeRgba = path.join(c104EvidenceDir, "native.rgba");
    const nativeScenePath = path.join(c104EvidenceDir, "native-scene.json");
    const nativeStarted = performance.now();
    const nativeRun = spawnSync(
      binPath,
      [
        "project",
        "--document",
        wirePath,
        "--width",
        String(expected.width),
        "--height",
        String(expected.height),
        "--profile",
        "shapes",
        "--png",
        nativePng,
        "--rgba",
        nativeRgba,
        "--scene",
        nativeScenePath,
      ],
      { encoding: "utf8" },
    );
    const nativeMs = performance.now() - nativeStarted;
    expect(nativeRun.status, nativeRun.stderr).toBe(0);
    const nativeScene = JSON.parse(fs.readFileSync(nativeScenePath, "utf8")) as NativeScene;
    const nativePixels = fs.readFileSync(nativeRgba);
    const nativePngBytes = fs.readFileSync(nativePng);

    const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const wasmStarted = performance.now();
    const wasmScene = renderer.projectShapes(document, expected.width, expected.height);
    const wasmMs = performance.now() - wasmStarted;
    for (const hit of expected.hit) {
      expect(renderer.hitTest(hit.x, hit.y)).toBe(hit.id);
    }
    renderer.dispose();

    const browser = await renderInBrowser(wire, expected, "shapes");
    try {
      assertScene(nativeScene, expected);
      assertScene(sceneFromRenderer(wasmScene), expected);
      assertScene(sceneFromRenderer(browser.scene), expected);
      expect(wasmScene.layoutContentHash).toBe(nativeScene.layoutContentHash);
      expect(browser.scene.layoutContentHash).toBe(nativeScene.layoutContentHash);
      expect(wasmScene.diagnostics).toEqual(nativeScene.diagnostics);
      expect(browser.scene.diagnostics).toEqual(nativeScene.diagnostics);

      const wasmRgba = Buffer.from(wasmScene.rgba);
      const browserRgba = Buffer.from(browser.scene.rgba);
      const maxChannelWasmNode = maxChannelDelta(nativePixels, wasmRgba);
      const maxChannelBrowser = maxChannelDelta(nativePixels, browserRgba);
      const maxChannel = Math.max(maxChannelWasmNode, maxChannelBrowser);
      const geometryDelta = Math.max(
        maxGeometryDelta(nativeScene.nodes, wasmScene.nodes),
        maxGeometryDelta(nativeScene.nodes, browser.scene.nodes),
      );
      expect(geometryDelta).toBeLessThanOrEqual(expected.geometryToleranceCssPx);
      expect(maxChannel).toBe(0);
      expect(wasmRgba).toEqual(nativePixels);
      expect(browserRgba).toEqual(nativePixels);
      expect(Buffer.from(wasmScene.png)).toEqual(nativePngBytes);
      expect(Buffer.from(browser.scene.png)).toEqual(nativePngBytes);

      for (const sample of expected.samples) {
        const idx = (sample.y * expected.width + sample.x) * 4;
        expect(Array.from(nativePixels.subarray(idx, idx + 4))).toEqual(sample.rgba);
      }

      // More than half ink: a thin stroke of anti-aliased text has few pixels of the pure color.
      const countColor = (
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        rgba: [number, number, number, number],
      ): number => {
        let count = 0;
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const idx = (y * expected.width + x) * 4;
            if ([0, 1, 2].every((channel) => nativePixels[idx + channel]! <= (rgba[channel]! + 240) / 2)) {
              count += 1;
            }
          }
        }
        return count;
      };

      const textInk: [number, number, number, number] = [15, 23, 42, 255];
      const plNfcInk = countColor(12, 48, 348, 76, textInk);
      const plNfdInk = countColor(12, 80, 172, 104, textInk);
      const rtlHebrewInk = countColor(12, 112, 112, 140, textInk);
      const rtlOverrideInk = countColor(124, 112, 204, 140, textInk);
      const clipTextInsideInk = countColor(12, 152, 36, 170, textInk);
      const clipTextBoundaryBleedInk =
        countColor(36, 152, 37, 171, textInk) + countColor(12, 170, 36, 171, textInk);
      const clipTextGrossOverflowInk =
        countColor(37, 152, 140, 190, textInk) + countColor(12, 171, 37, 190, textInk);

      expect(plNfcInk).toBeGreaterThan(500);
      expect(plNfdInk).toBeGreaterThan(150);
      expect(rtlHebrewInk).toBeGreaterThan(100);
      expect(rtlOverrideInk).toBeGreaterThan(100);
      expect(clipTextInsideInk).toBeGreaterThan(50);
      expect(clipTextBoundaryBleedInk).toBe(0);
      expect(clipTextGrossOverflowInk).toBe(0);

      fs.writeFileSync(path.join(c104EvidenceDir, "browser.png"), browser.scene.png);
      fs.writeFileSync(path.join(c104EvidenceDir, "node-wasm.png"), wasmScene.png);

      const parityReport = {
        slice: "C1-04",
        geometryToleranceCssPx: expected.geometryToleranceCssPx,
        visualCriterion: expected.visualCriterion,
        maxAbsGeometryDeltaCssPx: geometryDelta,
        maxAbsChannelDelta: maxChannel,
        maxAbsChannelDeltaNativeVsNodeWasm: maxChannelWasmNode,
        maxAbsChannelDeltaNativeVsBrowserWasm: maxChannelBrowser,
        rgbaByteIdentical: true,
        pngByteIdentical: true,
        revision: nativeScene.revision,
        layoutContentHash: nativeScene.layoutContentHash,
        nativeMs: Number(nativeMs.toFixed(3)),
        wasmNodeMs: Number(wasmMs.toFixed(3)),
        browserMs: Number(browser.elapsedMs.toFixed(3)),
        chromium: browser.chromium,
        sandboxFallback: browser.sandboxFallback,
        browserBundleBytes: browser.bundleBytes,
        surface: { width: expected.width, height: expected.height, dpr: 1 },
        observations: {
          plNfcInkPixels: plNfcInk,
          plNfdInkPixels: plNfdInk,
          rtlHebrewInkPixels: rtlHebrewInk,
          rtlBidiOverrideInkPixels: rtlOverrideInk,
          clipTextInsideInkPixels: clipTextInsideInk,
          clipTextBoundary1pxBleedPixels: clipTextBoundaryBleedInk,
          clipTextGrossOverflowInkPixels: clipTextGrossOverflowInk,
          diagnostics: nativeScene.diagnostics,
        },
      };
      fs.writeFileSync(path.join(c104EvidenceDir, "parity.json"), `${JSON.stringify(parityReport, null, 2)}\n`);
    } finally {
      await browser.close();
    }
  });

  it("matches native, node wasm and browser wasm on Arabic/Hebrew OFL fallback, mixed RTL Bidi, word wrap, missing glyphs and inherited frame clipping", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);

    const width = 320;
    const height = 220;
    const wireObj = {
      manifest: {
        format_version: 1,
        document_id: "doc-c104-extended",
        project_id: "proj-c104-extended",
        title: "C1-04 extended parity",
        created_at: "2026-12-17T00:00:00Z",
        updated_at: "2026-12-17T00:00:00Z",
        pages: [
          {
            id: "p1",
            name: "Extended",
            nodes: [
              {
                id: "canvas",
                kind: "frame",
                name: "Canvas",
                parent_id: null,
                children: ["arb", "heb_mix", "rlm_mix", "wrap_ltr", "missing", "outer_frame"],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width, height, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 245, g: 245, b: 245, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
              {
                id: "arb",
                kind: "text",
                name: "arb",
                parent_id: "canvas",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 12, y: 10, width: 120, height: 28, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 15, g: 23, b: 42, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
                text: { characters: "مرحبا 12", font_size: 20, font_id: "inter-regular-4.0" },
              },
              {
                id: "heb_mix",
                kind: "text",
                name: "heb-mix",
                parent_id: "canvas",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 148, y: 10, width: 160, height: 28, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 15, g: 23, b: 42, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
                text: { characters: "שלום abc 34", font_size: 18, font_id: "inter-regular-4.0" },
              },
              {
                id: "rlm_mix",
                kind: "text",
                name: "rlm-mix",
                parent_id: "canvas",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 12, y: 48, width: 150, height: 26, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 15, g: 23, b: 42, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
                text: { characters: "\u200F12 abc 34", font_size: 18, font_id: "inter-regular-4.0" },
              },
              {
                id: "wrap_ltr",
                kind: "text",
                name: "wrap-ltr",
                parent_id: "canvas",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 12, y: 84, width: 50, height: 52, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 15, g: 23, b: 42, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
                text: { characters: "AAAA BBBB", font_size: 18, font_id: "inter-regular-4.0" },
              },
              {
                id: "missing",
                kind: "text",
                name: "missing",
                parent_id: "canvas",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 80, y: 84, width: 120, height: 30, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 15, g: 23, b: 42, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
                text: { characters: "Hi \u2603 漢字", font_size: 18, font_id: "inter-regular-4.0" },
              },
              {
                id: "outer_frame",
                kind: "frame",
                name: "outer-frame",
                parent_id: "canvas",
                children: ["inner_group"],
                visible: true,
                locked: false,
                geometry: { x: 180, y: 120, width: 60, height: 48, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 210, g: 225, b: 245, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
              {
                id: "inner_group",
                kind: "group",
                name: "inner-group",
                parent_id: "outer_frame",
                children: ["clipped_rect"],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: "none",
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
              {
                id: "clipped_rect",
                kind: "rect",
                name: "clipped-rect",
                parent_id: "inner_group",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 20, y: 20, width: 60, height: 48, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10000, 10000],
                paint: { solid: { r: 210, g: 50, b: 50, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
            ],
            ordered_root_ids: ["canvas"],
          },
        ],
        active_branch: null,
        revision: 2,
      },
      tokens: [],
      components: [],
    };
    const wire = JSON.stringify(wireObj);
    const document = fromJson(wire);
    const hits = [
      { x: 190, y: 130, id: "outer_frame" },
      { x: 220, y: 150, id: "clipped_rect" },
      { x: 239, y: 167, id: "clipped_rect" },
      { x: 240, y: 167, id: "canvas" },
      { x: 255, y: 175, id: "canvas" },
    ];

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-c104-ext-"));
    try {
      const wirePath = path.join(tmpDir, "wire.json");
      const nativePng = path.join(tmpDir, "native.png");
      const nativeRgba = path.join(tmpDir, "native.rgba");
      const nativeScenePath = path.join(tmpDir, "native-scene.json");
      fs.writeFileSync(wirePath, wire);

      const nativeRun = spawnSync(
        binPath,
        [
          "project",
          "--document",
          wirePath,
          "--width",
          String(width),
          "--height",
          String(height),
          "--profile",
          "shapes",
          "--png",
          nativePng,
          "--rgba",
          nativeRgba,
          "--scene",
          nativeScenePath,
        ],
        { encoding: "utf8" },
      );
      expect(nativeRun.status, nativeRun.stderr).toBe(0);
      const nativeScene = JSON.parse(fs.readFileSync(nativeScenePath, "utf8")) as NativeScene;
      const nativePixels = fs.readFileSync(nativeRgba);
      const nativePngBytes = fs.readFileSync(nativePng);

      const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      const wasmScene = renderer.projectShapes(document, width, height);
      for (const hit of hits) {
        expect(renderer.hitTest(hit.x, hit.y)).toBe(hit.id);
      }
      renderer.dispose();

      const browser = await renderInBrowser(wire, { width, height, hit: hits }, "shapes");
      try {
        expect(wasmScene.layoutContentHash).toBe(nativeScene.layoutContentHash);
        expect(browser.scene.layoutContentHash).toBe(nativeScene.layoutContentHash);
        expect(wasmScene.nodes).toEqual(nativeScene.nodes);
        expect(browser.scene.nodes).toEqual(nativeScene.nodes);
        expect(wasmScene.diagnostics).toEqual(nativeScene.diagnostics);
        expect(browser.scene.diagnostics).toEqual(nativeScene.diagnostics);
        expect(maxChannelDelta(nativePixels, Buffer.from(wasmScene.rgba))).toBe(0);
        expect(maxChannelDelta(nativePixels, Buffer.from(browser.scene.rgba))).toBe(0);
        expect(Buffer.from(wasmScene.png)).toEqual(nativePngBytes);
        expect(Buffer.from(browser.scene.png)).toEqual(nativePngBytes);

        expect(nativeScene.diagnostics.some((d) => d.code === "FONT_FALLBACK" && d.nodeId === "arb" && d.message.includes("amiri-regular-1.001"))).toBe(true);
        expect(nativeScene.diagnostics.some((d) => d.code === "FONT_FALLBACK" && d.nodeId === "heb_mix" && d.message.includes("noto-sans-hebrew-3.001"))).toBe(true);
        expect(nativeScene.diagnostics.some((d) => d.code === "MISSING_GLYPH" && d.nodeId === "missing" && d.message.includes("U+2603"))).toBe(true);
      } finally {
        await browser.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("matches native, node wasm and browser wasm when text_composition.fallback_font_id picks the fallback face (D61)", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    const width = 120;
    const height = 40;
    const base = {
      kind: "text",
      visible: true,
      locked: false,
      layout: "none",
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [10000, 10000],
      paint: { solid: { r: 15, g: 23, b: 42, a: 255 } },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
      children: [],
      parent_id: "canvas",
    };
    // U+25CC is missing from Inter and present in both bundled fallbacks (Noto Sans Hebrew, Amiri).
    const label = (id: string, y: number, fallback: string | null) => ({
      ...base,
      id,
      name: id,
      geometry: { x: 8, y, width: 100, height: 16, rotation: 0 },
      text: { characters: "a \u25CC b", font_size: 14, font_id: "inter-regular-4.0" },
      surface: { text_composition: { direction: "auto", ligatures: true, fallback_font_id: fallback } },
    });
    const wire = JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-d61",
        project_id: "proj-d61",
        title: "D61 fallback face parity",
        created_at: "2026-12-21T00:00:00Z",
        updated_at: "2026-12-21T00:00:00Z",
        pages: [
          {
            id: "p1",
            name: "Fallback",
            nodes: [
              {
                ...base,
                id: "canvas",
                kind: "frame",
                name: "Canvas",
                parent_id: null,
                children: ["fb_default", "fb_amiri"],
                geometry: { x: 0, y: 0, width, height, rotation: 0 },
                paint: { solid: { r: 245, g: 245, b: 245, a: 255 } },
              },
              label("fb_default", 2, null),
              label("fb_amiri", 20, "amiri-regular-1.001"),
            ],
            ordered_root_ids: ["canvas"],
          },
        ],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    });
    const document = fromJson(wire);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-d61-"));
    try {
      const wirePath = path.join(tmpDir, "wire.json");
      const nativeRgba = path.join(tmpDir, "native.rgba");
      const nativePng = path.join(tmpDir, "native.png");
      const nativeScenePath = path.join(tmpDir, "native-scene.json");
      fs.writeFileSync(wirePath, wire);
      const nativeRun = spawnSync(
        binPath,
        ["project", "--document", wirePath, "--width", String(width), "--height", String(height), "--profile", "shapes", "--png", nativePng, "--rgba", nativeRgba, "--scene", nativeScenePath],
        { encoding: "utf8" },
      );
      expect(nativeRun.status, nativeRun.stderr).toBe(0);
      const nativeScene = JSON.parse(fs.readFileSync(nativeScenePath, "utf8")) as NativeScene;
      const nativePixels = fs.readFileSync(nativeRgba);

      const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      const wasmScene = renderer.projectShapes(document, width, height);
      renderer.dispose();
      const browser = await renderInBrowser(wire, { width, height, hit: [] }, "shapes");
      try {
        expect(wasmScene.layoutContentHash).toBe(nativeScene.layoutContentHash);
        expect(wasmScene.diagnostics).toEqual(nativeScene.diagnostics);
        expect(browser.scene.diagnostics).toEqual(nativeScene.diagnostics);
        expect(maxChannelDelta(nativePixels, Buffer.from(wasmScene.rgba))).toBe(0);
        expect(maxChannelDelta(nativePixels, Buffer.from(browser.scene.rgba))).toBe(0);
        const faceOf = (nodeId: string) => nativeScene.diagnostics.find((d) => d.code === "FONT_FALLBACK" && d.nodeId === nodeId)?.message ?? "";
        expect(faceOf("fb_default")).toContain("noto-sans-hebrew-3.001");
        expect(faceOf("fb_amiri")).toContain("amiri-regular-1.001");
        expect(nativeScene.diagnostics.some((d) => d.code === "MISSING_GLYPH")).toBe(false);
      } finally {
        await browser.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

function sceneFromRenderer(scene: RendererScene): NativeScene {
  return {
    revision: scene.revision,
    width: scene.width,
    height: scene.height,
    layoutContentHash: scene.layoutContentHash,
    nodes: scene.nodes,
    diagnostics: scene.diagnostics,
    pngBase64: "",
    rgbaBase64: "",
  };
}

function assertScene(scene: NativeScene, expected: ExpectedFile): void {
  expect(scene.revision).toBe(expected.revision);
  expect(scene.width).toBe(expected.width);
  expect(scene.height).toBe(expected.height);
  expect(scene.nodes.map((node) => node.id)).toEqual(expected.nodes.map((node) => node.id));
  for (let i = 0; i < expected.nodes.length; i += 1) {
    const got = scene.nodes[i];
    const want = expected.nodes[i];
    const tol = expected.geometryToleranceCssPx;
    expect(got.kind).toBe(want.kind);
    expect(Math.abs(got.x - want.x)).toBeLessThanOrEqual(tol);
    expect(Math.abs(got.y - want.y)).toBeLessThanOrEqual(tol);
    expect(Math.abs(got.width - want.width)).toBeLessThanOrEqual(tol);
    expect(Math.abs(got.height - want.height)).toBeLessThanOrEqual(tol);
    expect(got.painted).toBe(want.painted);
  }
  expect(scene.diagnostics.map((item) => ({ code: item.code, nodeId: item.nodeId }))).toEqual(expected.diagnostics);
}

function maxGeometryDelta(
  left: ExpectedFile["nodes"],
  right: ExpectedFile["nodes"],
): number {
  let max = 0;
  for (let i = 0; i < left.length; i += 1) {
    max = Math.max(
      max,
      Math.abs(left[i].x - right[i].x),
      Math.abs(left[i].y - right[i].y),
      Math.abs(left[i].width - right[i].width),
      Math.abs(left[i].height - right[i].height),
    );
  }
  return max;
}

function maxChannelDelta(left: Buffer, right: Buffer): number {
  expect(left.length).toBe(right.length);
  let max = 0;
  for (let i = 0; i < left.length; i += 1) {
    max = Math.max(max, Math.abs(left[i] - right[i]));
  }
  return max;
}

function findChrome(): string {
  // Playwright knows its own browser path on every OS (the cache scan below is Linux only).
  const bundled = (createRequire(import.meta.url)(findPlaywright()) as { chromium: { executablePath(): string } }).chromium.executablePath();
  if (fs.existsSync(bundled)) return bundled;
  const root = path.join(os.homedir(), ".cache/ms-playwright");
  const dirs = fs
    .readdirSync(root)
    .filter((entry) => /^chromium-\d+$/.test(entry))
    .sort((a, b) => Number(a.slice("chromium-".length)) - Number(b.slice("chromium-".length)));
  const latest = dirs.at(-1);
  if (!latest) throw new Error(`no Playwright Chromium under ${root}`);
  // Newer Playwright builds ship chrome-linux64/, older ones (e.g. 1.55 in CI) chrome-linux/.
  const candidates = ["chrome-linux64/chrome", "chrome-linux/chrome"].map((rel) => path.join(root, latest, rel));
  const exe = candidates.find((candidate) => fs.existsSync(candidate));
  if (!exe) throw new Error(`missing Chromium executable under ${path.join(root, latest)}`);
  return exe;
}

function findPlaywright(): string {
  // Prefer the workspace devDependency (root package.json pins playwright), then the npx cache.
  try {
    return createRequire(import.meta.url).resolve("playwright");
  } catch {
    // fall through to the npx cache lookup
  }
  const root = path.join(os.homedir(), ".npm/_npx");
  if (fs.existsSync(root)) {
    for (const entry of fs.readdirSync(root)) {
      const candidate = path.join(root, entry, "node_modules/playwright/index.js");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error("playwright package not found in the npm npx cache");
}

async function buildBrowserBundle(profile: "rectangles" | "shapes" = "rectangles"): Promise<{
  distDir: string;
  bundleBytes: number;
  cleanup: () => void;
}> {
  const req = createRequire(import.meta.url);
  const viteEntry = req.resolve("vite", {
    // Not from here: this package has no Vite of its own, and Node would go up to one outside the repository.
    paths: [path.resolve(repo, "apps/web"), path.dirname(req.resolve("vitest/package.json"))],
  });
  const { build } = (await import(pathToFileURL(viteEntry).href)) as {
    build: (config: Record<string, unknown>) => Promise<unknown>;
  };

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-m1-04-bundle-"));
  const outDir = path.join(workDir, "dist");
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
  </head>
  <body>
    <script type="module" src="./entry.ts"></script>
  </body>
</html>
`;
  const entry = `import { fromJson } from "@layouthero/core";
import { GEOMETRY_TOLERANCE_CSS_PX, openRustRenderer } from "@layouthero/renderer";

declare global {
  interface Window {
    __runParityCase?: (request: {
      wire: string;
      width: number;
      height: number;
      hits: Array<{ x: number; y: number }>;
    }) => Promise<unknown>;
  }
}

window.__runParityCase = async ({ wire, width, height, hits }) => {
  const wasmResponse = await fetch("/lh_adapter.wasm");
  if (!wasmResponse.ok) {
    throw new Error(\`failed to fetch wasm: \${wasmResponse.status}\`);
  }
  const wasmBytes = new Uint8Array(await wasmResponse.arrayBuffer());
  const renderer = await openRustRenderer(wasmBytes);
  const document = fromJson(wire);

  let fractionalError: string | null = null;
  try {
    renderer.project(document, width + 0.5, height);
  } catch (error) {
    fractionalError = error instanceof Error ? error.message : String(error);
  }

  const scene = ${profile === "shapes" ? "renderer.projectShapes(document, width, height)" : "renderer.project(document, width, height)"};
  const hitResults = hits.map((point) => ({
    x: point.x,
    y: point.y,
    id: renderer.hitTest(point.x, point.y),
  }));

  renderer.dispose();
  renderer.dispose();

  let disposedProjectError: string | null = null;
  try {
    renderer.project(document, width, height);
  } catch (error) {
    disposedProjectError = error instanceof Error ? error.message : String(error);
  }

  let disposedHitError: string | null = null;
  try {
    renderer.hitTest(hits[0]?.x ?? 0, hits[0]?.y ?? 0);
  } catch (error) {
    disposedHitError = error instanceof Error ? error.message : String(error);
  }

  return {
    tolerance: GEOMETRY_TOLERANCE_CSS_PX,
    fractionalError,
    disposedProjectError,
    disposedHitError,
    hitResults,
    scene: {
      revision: scene.revision,
      width: scene.width,
      height: scene.height,
      layoutContentHash: scene.layoutContentHash,
      nodes: scene.nodes,
      diagnostics: scene.diagnostics,
      png: Array.from(scene.png),
      rgba: Array.from(scene.rgba),
    },
  };
};
`;
  fs.writeFileSync(path.join(workDir, "index.html"), html);
  fs.writeFileSync(path.join(workDir, "entry.ts"), entry);

  await build({
    root: workDir,
    mode: "production",
    logLevel: "silent",
    resolve: {
      alias: {
        "@layouthero/renderer": path.join(here, "index.ts"),
        "@layouthero/core": path.resolve(repo, "packages/core/src/index.ts"),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      target: "es2023",
    },
  });

  const assetsDir = path.join(outDir, "assets");
  const jsFiles = fs.readdirSync(assetsDir).filter((file) => file.endsWith(".js"));
  expect(jsFiles.length).toBeGreaterThan(0);
  let bundleBytes = 0;
  for (const file of jsFiles) {
    const code = fs.readFileSync(path.join(assetsDir, file), "utf8");
    bundleBytes += Buffer.byteLength(code);
    expect(code).not.toMatch(/LayoutHeroAbi|node:zlib|node:buffer|Buffer\.from|createRequire/);
  }
  fs.copyFileSync(wasmPath, path.join(outDir, "lh_adapter.wasm"));

  return {
    distDir: outDir,
    bundleBytes,
    cleanup: () => {
      fs.rmSync(workDir, { recursive: true, force: true });
    },
  };
}

function startStaticServer(rootDir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const mimeTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
  };
  const server = http.createServer((req, res) => {
    const reqPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const resolved = path.resolve(rootDir, rel);
    if (resolved !== rootDir && !resolved.startsWith(`${rootDir}${path.sep}`)) {
      res.statusCode = 403;
      res.end("forbidden");
      return;
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", mimeTypes[path.extname(resolved)] ?? "application/octet-stream");
    fs.createReadStream(resolved).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("failed to bind static parity server"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

async function renderInBrowser(
  wire: string,
  expected: Pick<ExpectedFile, "width" | "height" | "hit">,
  profile: "rectangles" | "shapes" = "rectangles",
): Promise<{
  scene: RendererScene;
  elapsedMs: number;
  chromium: string;
  sandboxFallback: string | null;
  bundleBytes: number;
  close: () => Promise<void>;
}> {
  const bundle = await buildBrowserBundle(profile);
  const server = await startStaticServer(bundle.distDir);
  const playwrightPath = findPlaywright();
  const { chromium } = (await import(playwrightPath)) as {
    chromium: {
      launch(options: { executablePath: string; headless: boolean; args?: string[] }): Promise<{
        version(): string;
        newPage(): Promise<{
          on(event: "pageerror", listener: (error: Error) => void): void;
          on(event: "console", listener: (msg: { type(): string; text(): string }) => void): void;
          goto(url: string, options?: { waitUntil?: "load" | "networkidle" }): Promise<unknown>;
          evaluate<T, A>(fn: (arg: A) => Promise<T>, arg: A): Promise<T>;
        }>;
        close(): Promise<void>;
      }>;
    };
  };
  const executablePath = findChrome();
  let sandboxFallback: string | null = null;
  let browser: Awaited<ReturnType<typeof chromium.launch>>;
  try {
    browser = await chromium.launch({ executablePath, headless: true });
  } catch (error) {
    sandboxFallback = error instanceof Error ? error.message : String(error);
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
  }

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const closeAll = async () => {
    await browser.close();
    await server.close();
    bundle.cleanup();
  };

  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    await page.goto(server.url, { waitUntil: "networkidle" });
    const started = performance.now();
    const result = await page.evaluate(
      async (arg) => {
        if ("LayoutHeroAbi" in globalThis || "Buffer" in globalThis) {
          throw new Error("unexpected global ABI or Buffer in browser context");
        }
        const runner = (window as unknown as {
          __runParityCase?: (input: typeof arg) => Promise<{
            tolerance: number;
            fractionalError: string | null;
            disposedProjectError: string | null;
            disposedHitError: string | null;
            hitResults: Array<{ x: number; y: number; id: string | null }>;
            scene: {
              revision: number;
              width: number;
              height: number;
              layoutContentHash: string;
              nodes: ExpectedFile["nodes"];
              diagnostics: Array<{ code: string; nodeId: string | null; message: string }>;
              png: number[];
              rgba: number[];
            };
          }>;
        }).__runParityCase;
        if (!runner) {
          throw new Error("browser parity bundle did not register __runParityCase");
        }
        return runner(arg);
      },
      {
        wire,
        width: expected.width,
        height: expected.height,
        hits: expected.hit.map(({ x, y }) => ({ x, y })),
      },
    );
    const elapsedMs = performance.now() - started;

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(result.tolerance).toBe(GEOMETRY_TOLERANCE_CSS_PX);
    expect(result.fractionalError).toMatch(/fractional/);
    expect(result.disposedProjectError).toMatch(/disposed/);
    expect(result.disposedHitError).toMatch(/disposed/);
    expect(result.hitResults).toEqual(expected.hit);

    return {
      scene: {
        revision: result.scene.revision,
        width: result.scene.width,
        height: result.scene.height,
        layoutContentHash: result.scene.layoutContentHash,
        nodes: result.scene.nodes,
        diagnostics: result.scene.diagnostics,
        png: Uint8Array.from(result.scene.png),
        rgba: Uint8Array.from(result.scene.rgba),
      },
      elapsedMs,
      chromium: browser.version(),
      sandboxFallback,
      bundleBytes: bundle.bundleBytes,
      close: closeAll,
    };
  } catch (error) {
    await closeAll();
    throw error;
  }
}
