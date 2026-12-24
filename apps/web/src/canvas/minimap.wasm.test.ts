/**
 * @vitest-environment node
 *
 * ED10: a page whose frames are far beyond the 4096 px render limit. The minimap keeps them
 * visible and aimable, and the view it navigates to is drawn by the real engine.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentStore, fromJson, type Document } from "@layouthero/core";
import { centerCameraOn } from "./camera.ts";
import { createRectCommand } from "./frameCommand.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { contentOutsideView, MIN_MARKER, markerRect, minimapClickTarget, minimapModel, shownViewport } from "./minimap.ts";
import { engineRegion, renderWindowForCamera } from "./renderRegion.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixturePath = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-09-ellipse.json");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;
const VIEW = { width: 800, height: 600 };

function farPage(): Document {
  const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixturePath, "utf8")) });
  const built = createRectCommand({
    document: store.getDocument(),
    pageId: store.getDocument().manifest.pages[0]!.id.value,
    name: "Far",
    geometry: { x: 90000, y: 60000, width: 200, height: 100 },
  });
  if (!built.ok || !applyCanvasCommand(store, built.batch).ok) throw new Error("setup failed");
  return store.getDocument();
}

withWasm("ED10 distant frames", () => {
  it("navigates from the minimap to a frame 90 000 px away and the engine draws it there", async () => {
    const document = farPage();
    const page = document.manifest.pages[0]!;
    const far = page.nodes.find((node) => node.name === "Far")!;
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const camera = { x: 0, y: 0, zoom: 1 };
      const model = minimapModel({
        page,
        sceneNodes: renderer.projectShapes(document, 800, 600).nodes,
        camera,
        viewSize: VIEW,
        width: 168,
        height: 112,
      })!;
      const rect = model.frameRects.find((frame) => frame.id === far.id.value)!.rect;
      expect(rect.width).toBeLessThan(1); // drawn to scale it would be invisible
      const marker = markerRect(rect);
      expect(marker.width).toBeGreaterThanOrEqual(MIN_MARKER);

      // A click 4 map pixels off the marker still lands exactly on the frame centre.
      const target = minimapClickTarget(model, marker.x + marker.width / 2 - 4, marker.y + marker.height / 2);
      expect(target.x).toBeCloseTo(90100, 3);
      expect(target.y).toBeCloseTo(60050, 3);

      const moved = centerCameraOn(VIEW, target.x, target.y, camera.zoom);
      const window = engineRegion(renderWindowForCamera(moved, VIEW, moved.zoom));
      const scene = renderer.projectShapesRegion!(document, 1440, 810, window);
      const box = scene.nodes.find((node) => node.id === far.id.value)!;
      expect(box.painted).toBe(true);
      expect(box.x + box.width / 2).toBeCloseTo(moved.x + VIEW.width / 2, 3);
      expect(box.y + box.height / 2).toBeCloseTo(moved.y + VIEW.height / 2, 3);
      expect(renderer.hitTest(90100, 60050)).toBe(far.id.value);
    } finally {
      renderer.dispose();
    }
  });

  it("keeps the viewport box inside the map when the view is off the content", () => {
    const page = farPage().manifest.pages[0]!;
    const model = minimapModel({
      page,
      sceneNodes: null,
      camera: { x: 500000, y: -500000, zoom: 1 },
      viewSize: VIEW,
      width: 168,
      height: 112,
    })!;
    const shown = shownViewport(model);
    expect(shown.x + shown.width).toBeLessThanOrEqual(168);
    expect(shown.x).toBeGreaterThanOrEqual(0);
    expect(shown.y).toBeGreaterThanOrEqual(0);
    expect(shown.width).toBeGreaterThanOrEqual(MIN_MARKER);
  });
});

describe("ED10 minimap visibility", () => {
  it("is needed only while part of the page is outside the view", () => {
    const page = JSON.parse(fs.readFileSync(fixturePath, "utf8")).manifest.pages[0];
    const at = (x: number) =>
      contentOutsideView(
        minimapModel({ page, sceneNodes: null, camera: { x, y: -1000, zoom: 0.1 }, viewSize: VIEW, width: 168, height: 112 })!,
      );
    expect(at(-1000)).toBe(false);
    expect(at(50000)).toBe(true);
  });
});
