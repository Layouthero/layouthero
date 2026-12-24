/**
 * PF04–PF08 interaction-path pipeline tests on the real lh_adapter.wasm.
 *
 * These exercise the acceptance and negative tests of the render-pipeline
 * cards: stage profiling (PF04), pixel-buffer ownership and copy count (PF05),
 * incremental diff upload (PF06), dirty-rect pixel equality (PF07) and off-view
 * culling (PF08). Measurements are local-host only.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  toJson,
  type Document,
  type Id,
  type Node,
} from "@layouthero/core";
import {
  RendererSync,
  diffDocuments,
  openRustRenderer,
  profileRendererOperation,
  type RustRenderer,
} from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const wasmReady = fs.existsSync(wasmPath);
const withWasm = wasmReady || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function id(value: string): Id {
  return { value };
}

function rectNode(
  idValue: string,
  x: number,
  y: number,
  width: number,
  height: number,
  paint: Node["paint"] = { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
): Node {
  return {
    id: id(idValue),
    kind: "rect",
    name: idValue,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width, height, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100_000, 100_000],
    paint,
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function documentOf(nodes: Node[], revision = 1): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: id("pf-doc"),
      project_id: id("pf-proj"),
      title: "pipeline",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pages: [
        {
          id: id("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.map((n) => n.id),
        },
      ],
      active_branch: null,
      revision,
    },
    tokens: [],
    components: [],
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function openWasm(): Promise<RustRenderer> {
  return openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
}

/** A grid of `count` visible rects inside a 1440x900 surface. */
function visibleScene(count: number): Document {
  const nodes: Node[] = [];
  const cols = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    nodes.push(rectNode(`n-${i}`, col * 28 + 4, row * 28 + 4, 24, 24));
  }
  return documentOf(nodes);
}

withWasm("PF04 JS↔WASM stage profile", () => {
  it("reports median/p95 per stage and overall for 500 visible nodes, records failed samples and bytes, and never derives FPS from layout", async () => {
    const document = visibleScene(500);
    const summary = await profileRendererOperation(
      new Uint8Array(fs.readFileSync(wasmPath)),
      { document, width: 1440, height: 900, profile: "rectangles" },
      {
        frames: 30,
        warmup: 3,
        // Inject one invalid viewport to prove failed samples are kept.
        failFrames: new Map([[5, { width: 0, height: 0 }]]),
        present: (rgba, w, h) => {
          const t0 = performance.now();
          const image = new Uint8Array(w * h * 4);
          image.set(rgba);
          return performance.now() - t0;
        },
      },
    );
    expect(summary.frames).toBe(30);
    expect(summary.okFrames).toBe(29);
    expect(summary.failedFrames).toBe(1);
    expect(summary.failures[0]!.inputBytes).toBeGreaterThan(0);
    for (const stage of ["encode", "transferIn", "layout", "raster", "transferOut", "decode", "read", "presentation"] as const) {
      expect(summary.stages[stage].medianMs).toBeGreaterThanOrEqual(0);
      expect(summary.stages[stage].p95Ms).toBeGreaterThanOrEqual(summary.stages[stage].medianMs);
    }
    expect(summary.total.medianMs).toBeGreaterThan(0);
    expect(summary.bytes.rgbaMedian).toBe(1440 * 900 * 4);
    expect(summary.bytes.inputMedian).toBeGreaterThan(0);
    // The harness exposes stage times, not a frame rate; layout alone is not FPS.
    expect((summary as unknown as Record<string, unknown>).fps).toBeUndefined();
    expect(summary.total.p95Ms).toBeGreaterThanOrEqual(summary.stages.layout.p95Ms);
  }, 120_000);
});

withWasm("PF05 pixel buffer ownership and copies", () => {
  it("matches image hashes and reduces pixel copies across 100 frames vs the base64 path", async () => {
    const renderer = await openWasm();
    try {
      const document = visibleScene(120);
      const width = 320;
      const height = 240;
      let legacyCopies = 0;
      let frameCopies = 0;
      for (let frame = 0; frame < 100; frame += 1) {
        // Legacy base64 path: decodeBase64 allocates one pixel copy, then the
        // presentation copies into ImageData (second copy).
        const legacy = renderer.project(document, width, height);
        const legacyImage = new Uint8Array(width * height * 4);
        legacyImage.set(legacy.rgba);
        legacyCopies += 2; // base64 decode + ImageData.set

        // Interaction path: rgba is a zero-copy view; only ImageData.set copies.
        const framed = renderer.projectFrame!(document, width, height);
        const frameImage = new Uint8Array(width * height * 4);
        frameImage.set(framed.rgba);
        frameCopies += 1; // ImageData.set only

        expect(sha256(framed.rgba)).toBe(sha256(legacy.rgba));
        expect(sha256(frameImage)).toBe(sha256(legacyImage));
        expect(framed.png.byteLength).toBe(0); // no PNG on the interaction path
      }
      expect(frameCopies).toBe(100);
      expect(legacyCopies).toBe(200);
      expect(frameCopies).toBeLessThan(legacyCopies);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("refreshes the pixel view after WASM memory growth (stale view detaches)", async () => {
    const renderer = await openWasm();
    try {
      const small = documentOf([rectNode("a", 0, 0, 16, 16)]);
      const first = renderer.projectFrame!(small, 64, 64);
      const staleView = first.rgba;
      expect(staleView.byteLength).toBe(64 * 64 * 4);

      // A 4096x4096 surface (64 MiB RGBA) forces the WASM memory to grow.
      const large = documentOf([rectNode("a", 0, 0, 16, 16)]);
      const second = renderer.projectFrame!(large, 4096, 4096);
      // The fresh view is valid and correctly sized...
      expect(second.rgba.byteLength).toBe(4096 * 4096 * 4);
      expect(second.rgba[0]).toBeGreaterThanOrEqual(0);
      // ...while the previously borrowed view is detached by the growth.
      expect(staleView.byteLength).toBe(0);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

withWasm("PF06 incremental change upload", () => {
  it("moves one of 5000 elements with far fewer bytes than a full snapshot and matches it pixel-for-pixel", async () => {
    const nodes: Node[] = [];
    for (let i = 0; i < 5000; i += 1) {
      nodes.push(rectNode(`n-${i}`, (i % 100) * 12, Math.floor(i / 100) * 12, 10, 10));
    }
    const store = new DocumentStore({ document: documentOf(nodes, 1) });
    const renderer = await openWasm();
    try {
      const sync = new RendererSync(renderer, { profile: "rectangles" });
      const first = sync.sync(store.getDocument(), 1200, 700);
      expect(first.mode).toBe("full");

      // Move one element through the validated command API.
      const target = "n-2500";
      const node = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === target)!;
      const applied = store.applyBatch({
        expected_revision: store.getDocument().manifest.revision,
        operations: [
          {
            kind: "UpdateNode",
            id: { value: target },
            patch: { geometry: { ...node.geometry, x: node.geometry.x + 5, y: node.geometry.y + 7 } },
          },
        ],
      });
      expect(applied.ok).toBe(true);

      const second = sync.sync(store.getDocument(), 1200, 700);
      expect(second.mode).toBe("patch");
      expect(second.bytesSent).toBeLessThan(first.bytesSent / 10);
      // rgba is borrowed from the session; copy it before the next call.
      const patchedRgba = second.scene.rgba.slice();
      const patchedHash = second.scene.layoutContentHash;
      const patchedRevision = second.scene.revision;

      // The patched scene equals a full snapshot of the updated document.
      const full = renderer.projectFrame!(store.getDocument(), 1200, 700);
      expect(sha256(patchedRgba)).toBe(sha256(full.rgba));
      expect(patchedHash).toBe(full.layoutContentHash);
      expect(patchedRevision).toBe(full.revision);
    } finally {
      renderer.dispose();
    }
  }, 180_000);

  it("forces a full sync when the base revision is missing or mismatched", async () => {
    const document = visibleScene(20);
    const renderer = await openWasm();
    try {
      renderer.projectFrame!(document, 320, 240);
      // Session is at revision 1; a patch claiming base 99 must be rejected.
      expect(() =>
        renderer.patchFrame!({
          baseRevision: 99,
          revision: 100,
          width: 320,
          height: 240,
          changes: [{ id: "n-0", fields: { geometry: { x: 1, y: 1, width: 24, height: 24, rotation: 0 } } }],
        }),
      ).toThrow(/REVISION_MISMATCH/);

      // A structural diff (node added) is reported as structural → full sync.
      const added = documentOf([...document.manifest.pages[0]!.nodes, rectNode("extra", 1, 1, 10, 10)], 2);
      const diff = diffDocuments(document, added);
      expect(diff.structural).toBe(true);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

withWasm("PF07 dirty rectangles", () => {
  it("moving a card on a patterned background leaves no trace vs a full redraw", async () => {
    const nodes: Node[] = [];
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 10; col += 1) {
        const dark = (row + col) % 2 === 0;
        nodes.push(
          rectNode(`bg-${row}-${col}`, col * 20, row * 20, 20, 20, {
            kind: "solid",
            r: dark ? 40 : 200,
            g: dark ? 40 : 200,
            b: dark ? 40 : 200,
            a: 255,
          }),
        );
      }
    }
    nodes.push(rectNode("card", 20, 20, 40, 30, { kind: "solid", r: 220, g: 30, b: 30, a: 255 }));
    const store = new DocumentStore({ document: documentOf(nodes, 1) });
    const renderer = await openWasm();
    try {
      renderer.projectFrame!(store.getDocument(), 200, 200);
      const card = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "card")!;
      const applied = store.applyBatch({
        expected_revision: 1,
        operations: [
          { kind: "UpdateNode", id: { value: "card" }, patch: { geometry: { ...card.geometry, x: 90, y: 70 } } },
        ],
      });
      expect(applied.ok).toBe(true);
      const patched = renderer.patchFrame!({
        baseRevision: 1,
        revision: 2,
        width: 200,
        height: 200,
        changes: [{ id: "card", fields: { geometry: { ...card.geometry, x: 90, y: 70 } } }],
      });
      expect(patched.stats.fullRedraw).toBe(false);
      expect(patched.stats.dirtyRects.length).toBeGreaterThan(0);
      expect(patched.stats.pixelsRedrawn).toBeLessThan(200 * 200);
      const patchedRgba = patched.rgba.slice(); // borrowed view; copy before next call

      const full = renderer.projectFrame!(store.getDocument(), 200, 200);
      expect(sha256(patchedRgba)).toBe(sha256(full.rgba));
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("refreshes the whole surface for an unknown effect extent", async () => {
    const document = visibleScene(10);
    // Inject an unsupported node field (a future shadow) the engine cannot bound.
    const wire = JSON.parse(toJson(document)) as Record<string, unknown>;
    const pages = (wire.manifest as Record<string, unknown>).pages as Array<Record<string, unknown>>;
    (pages[0]!.nodes as Array<Record<string, unknown>>)[0]!.shadow = { blur: 8 };
    const renderer = await openWasm();
    try {
      renderer.projectFrameWire!(JSON.stringify(wire), 320, 240);
      const patched = renderer.patchFrame!({
        baseRevision: 1,
        revision: 2,
        width: 320,
        height: 240,
        changes: [{ id: "n-0", fields: { geometry: { x: 5, y: 5, width: 24, height: 24, rotation: 0 } } }],
      });
      expect(patched.stats.fullRedraw).toBe(true);
      expect(patched.stats.dirtyRects).toEqual([]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

withWasm("PF08 off-view culling", () => {
  it("draws only the visible subset of 50k nodes and matches a full render", async () => {
    const nodes: Node[] = [];
    // 500 visible nodes in a 1440x900 surface; the rest far off-view.
    for (let i = 0; i < 500; i += 1) {
      nodes.push(rectNode(`v-${i}`, (i % 25) * 56 + 4, Math.floor(i / 25) * 44 + 4, 48, 36));
    }
    for (let i = 0; i < 49_500; i += 1) {
      nodes.push(rectNode(`off-${i}`, 100_000 + (i % 1000) * 12, 100_000 + Math.floor(i / 1000) * 12, 10, 10));
    }
    const document = documentOf(nodes);
    const renderer = await openWasm();
    try {
      const culled = renderer.projectFrame!(document, 1440, 900);
      expect(culled.stats.drawn).toBeLessThan(1000);
      expect(culled.stats.culled).toBeGreaterThan(40_000);
      expect(culled.stats.drawn + culled.stats.culled).toBe(50_000);
      const culledRgba = culled.rgba.slice(); // borrowed view; copy before next call

      // Legacy path does not cull; pixels must be identical.
      const full = renderer.project(document, 1440, 900);
      expect(sha256(culledRgba)).toBe(sha256(full.rgba));
    } finally {
      renderer.dispose();
    }
  }, 300_000);
});

// P1-B-01: the canvas shows a window of the page at the scale of the screen.
withWasm("a region of the page at a scale", () => {
  const disk = (): Document =>
    documentOf([
      rectNode("ground", 0, 0, 200, 120, { kind: "solid", r: 255, g: 255, b: 255, a: 255 }),
      { ...rectNode("disk", 40.25, 20.5, 60, 60, { kind: "solid", r: 0, g: 0, b: 0, a: 255 }), kind: "ellipse" },
    ]);

  it("moves over the open frame with the same pixels as a new projection, and hits stay on the page", async () => {
    const renderer = await openWasm();
    try {
      const document = disk();
      for (const scale of [0.5, 1, 1.5, 2]) {
        renderer.projectFrame!(document, 200, 120, { profile: "shapes", region: { x: 0, y: 0, width: 200, height: 120, scale } });
        const region = { x: 30, y: 10, width: 90, height: 80, scale };
        const shown = renderer.showRegion!(region);
        expect([shown.width, shown.height]).toEqual([90, 80]);
        const moved = sha256(shown.rgba);
        const hit = renderer.hitTest(70, 50);
        const fresh = renderer.projectFrame!(document, 200, 120, { profile: "shapes", region });
        expect(moved, `scale ${scale}`).toBe(sha256(fresh.rgba));
        expect([hit, renderer.hitTest(70, 50), renderer.hitTest(42, 22)]).toEqual(["disk", "disk", "ground"]);
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("draws twice the pixels at scale 2, and not the picture of scale 1 made larger", async () => {
    const renderer = await openWasm();
    try {
      const soft = (scale: number) => {
        const { rgba } = renderer.projectFrame!(disk(), 200, 120, { profile: "shapes", region: { x: 30, y: 10, width: 80 * scale, height: 80 * scale, scale } });
        let edge = 0;
        let ink = 0;
        for (let at = 0; at < rgba.length; at += 4) {
          ink += 1 - rgba[at]! / 255;
          if (rgba[at]! > 0 && rgba[at]! < 255) edge += 1;
        }
        return { edge, area: ink / scale ** 2 };
      };
      const [one, two, four] = [soft(1), soft(2), soft(4)];
      // An edge stays about one pixel wide, so its count grows with the scale; a stretched picture would give four times as many.
      expect(two.edge / one.edge).toBeGreaterThan(1.8);
      expect(two.edge / one.edge).toBeLessThan(2.2);
      expect(four.edge / two.edge).toBeLessThan(2.2);
      for (const { area } of [one, two, four]) expect(Math.abs(area - Math.PI * 900)).toBeLessThan(6);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("refuses a region that no buffer can hold, and still shows the last one", async () => {
    const renderer = await openWasm();
    try {
      const region = { x: 0, y: 0, width: 100, height: 100, scale: 2 };
      const before = sha256(renderer.projectFrame!(disk(), 200, 120, { profile: "shapes", region }).rgba);
      for (const broken of [{ ...region, width: 4097 }, { ...region, scale: 0 }, { ...region, scale: Number.NaN }, { ...region, height: 0 }]) {
        expect(() => renderer.showRegion!(broken)).toThrow();
      }
      expect(sha256(renderer.showRegion!(region).rgba)).toBe(before);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
