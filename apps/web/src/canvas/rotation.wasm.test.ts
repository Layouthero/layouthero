/**
 * @vitest-environment node
 * Rotated layers: what the canvas selects, outlines and edits is what the real engine draws.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentStore, fromJson, type Document } from "@layouthero/core";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { deepHitStack } from "./deepSelect.ts";
import { groupSelectionCommand, reparentCommand, ungroupSelectionCommand, type HierarchyResult } from "./hierarchyCommand.ts";
import { marqueeSelectable, topmostSelectable, worldToLocalRect } from "./selection.ts";
import { resizeTurnedRect } from "./resizeRect.ts";
import type { SnapHandle } from "./snap.ts";
import { turnedBounds, turnedCorners } from "./turnedBox.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const W = 240;
const H = 200;

/** Every layer has a colour of its own, so a pixel names the layer it shows. */
const COLOURS: Record<string, [number, number, number]> = {
  root: [255, 255, 255],
  card: [230, 200, 40],
  round: [40, 160, 200],
  deep: [200, 0, 0],
  oval: [0, 140, 0],
  level: [120, 0, 160],
};

function node(id: string, kind: string, parent: string | null, children: string[], g: number[], extra: object = {}) {
  const [r, gr, b] = COLOURS[id]!;
  return {
    id, kind, name: id, parent_id: parent, children, visible: true, locked: false,
    geometry: { x: g[0], y: g[1], width: g[2], height: g[3], rotation: g[4] ?? 0 },
    layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { solid: { r, g: gr, b, a: 255 } },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

/** A turned frame that holds a round frame, a turned oval and a layer that turns back upright. */
function turnedDocument(): Document {
  const base = JSON.parse(fs.readFileSync(fixture, "utf8"));
  base.manifest.pages[0].nodes = [
    node("root", "frame", null, ["card"], [0, 0, W, H]),
    node("card", "frame", "root", ["round", "oval", "level"], [40, 50, 160, 100, 30]),
    node("round", "frame", "card", ["deep"], [10, 10, 60, 60], { surface: { corners: { radii: [30, 30, 0, 0], smooth: 0, proportion_lock: false } } }),
    node("deep", "rect", "round", [], [0, 0, 30, 30]),
    node("oval", "ellipse", "card", [], [80, 10, 60, 30, 20]),
    node("level", "rect", "card", [], [100, 60, 80, 24, -30]),
  ];
  base.manifest.pages[0].ordered_root_ids = ["root"];
  return fromJson(JSON.stringify(base));
}

async function draw(document: Document) {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    const scene = renderer.projectShapes(document, W, H);
    return { nodes: scene.nodes, rgba: scene.rgba.slice(), diagnostics: scene.diagnostics };
  } finally {
    renderer.dispose();
  }
}

const layerAt = (rgba: Uint8Array, x: number, y: number) => {
  const at = (y * W + x) * 4;
  return Object.keys(COLOURS).find((id) => COLOURS[id]!.every((value, c) => value === rgba[at + c]));
};

withWasm("rotated layers on the canvas (real wasm)", () => {
  it("selects, for every pixel, the layer the picture shows there", async () => {
    const document = turnedDocument();
    const { nodes, rgba, diagnostics } = await draw(document);
    expect(diagnostics).toEqual([]);
    const page = document.manifest.pages[0]!;
    const seen = new Map<string, number>();
    const wrong: string[] = [];
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const shown = layerAt(rgba, x, y);
        // Pixels on an edge may round either way.
        const inside = shown && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => layerAt(rgba, x + dx!, y + dy!) === shown);
        if (!inside) continue;
        seen.set(shown, (seen.get(shown) ?? 0) + 1);
        const hit = topmostSelectable(page, nodes, x + 0.5, y + 0.5).id;
        if (hit !== shown) wrong.push(`${x},${y}: ${hit} for ${shown}`);
      }
    }
    expect(wrong).toEqual([]);
    for (const id of Object.keys(COLOURS)) expect(seen.get(id), id).toBeGreaterThan(200);
  });

  it("reports the turn on the page, and none for a layer that turns back", async () => {
    const { nodes } = await draw(turnedDocument());
    const turn = (id: string) => nodes.find((n) => n.id === id)!.rotation;
    expect([turn("root"), turn("card"), turn("deep"), turn("oval"), turn("level")]).toEqual([undefined, 30, 30, 50, undefined]);
  });

  it("finds a turned layer by its turned box in the deep list and the marquee", async () => {
    const document = turnedDocument();
    const page = document.manifest.pages[0]!;
    const { nodes } = await draw(document);
    const oval = nodes.find((n) => n.id === "oval")!;
    const [cx, cy] = [oval.x + oval.width / 2, oval.y + oval.height / 2];
    expect(deepHitStack(page, nodes, cx, cy).map((hit) => hit.id)).toEqual(["oval", "card", "root"]);
    // 25 px along the long side is inside; the same distance along the upright box is not.
    const along = (degrees: number) => deepHitStack(page, nodes, cx + 25 * Math.cos((degrees * Math.PI) / 180), cy + 25 * Math.sin((degrees * Math.PI) / 180)).some((hit) => hit.id === "oval");
    expect([along(50), along(0)]).toEqual([true, false]);
    const around = turnedBounds(oval);
    expect(marqueeSelectable(page, nodes, around, "contain")).toEqual(["oval"]);
    expect(marqueeSelectable(page, nodes, { ...around, height: around.height - 4 }, "contain")).toEqual([]);
  });

  it("gives back the authored position of a layer inside a turned one, so a drag does not jump", async () => {
    const document = turnedDocument();
    const page = document.manifest.pages[0]!;
    const { nodes } = await draw(document);
    for (const id of ["round", "deep", "oval", "level"]) {
      const { x, y } = page.nodes.find((n) => n.id.value === id)!.geometry;
      const { rect } = worldToLocalRect(page, nodes, id, nodes.find((n) => n.id === id)!);
      expect(rect.x, id).toBeCloseTo(x, 2);
      expect(rect.y, id).toBeCloseTo(y, 2);
    }
  });

  it("resizing inside a turned frame follows the pointer and keeps the opposite side in place", async () => {
    /** Handle positions on the page, in the order of `turnedCorners`. */
    const handles = (box: Parameters<typeof turnedCorners>[0]) => {
      const [nw, ne, se, sw] = turnedCorners(box) as [Point, Point, Point, Point];
      const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      return { nw, ne, se, sw, n: mid(nw, ne), e: mid(ne, se), s: mid(sw, se), w: mid(nw, sw) };
    };
    type Point = { x: number; y: number };
    const opposite = { nw: "se", ne: "sw", se: "nw", sw: "ne", n: "s", s: "n", e: "w", w: "e" } as const;
    for (const id of ["round", "deep", "oval"]) {
      for (const handle of Object.keys(opposite) as SnapHandle[]) {
        const store = new DocumentStore({ document: turnedDocument() });
        const page = store.current.manifest.pages[0]!;
        const { nodes } = await draw(store.current);
        const box = nodes.find((n) => n.id === id)!;
        const before = handles(box);
        // Pull the handle 9 px away from the middle of the layer, as seen on the page.
        const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const length = Math.hypot(before[handle].x - centre.x, before[handle].y - centre.y);
        const [dx, dy] = [((before[handle].x - centre.x) / length) * 9, ((before[handle].y - centre.y) / length) * 9];
        const resized = resizeTurnedRect(box, box.rotation!, handle, dx, dy, false, false);
        const { rect } = worldToLocalRect(page, nodes, id, resized);
        const node = page.nodes.find((n) => n.id.value === id)!;
        expect(applyCanvasCommand(store, { expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: node.id, patch: { geometry: { ...node.geometry, ...rect } } }] }).ok).toBe(true);
        const after = handles((await draw(store.current)).nodes.find((n) => n.id === id)!);
        const name = `${id} ${handle}`;
        expect(after[opposite[handle]].x, name).toBeCloseTo(before[opposite[handle]].x, 1);
        expect(after[opposite[handle]].y, name).toBeCloseTo(before[opposite[handle]].y, 1);
        expect(after[handle].x, name).toBeCloseTo(before[handle].x + dx, 1);
        expect(after[handle].y, name).toBeCloseTo(before[handle].y + dy, 1);
      }
    }
    // Whole pixels are whole along the layer's own sides.
    const snapped = resizeTurnedRect({ x: 10, y: 10, width: 40, height: 20 }, 30, "se", 7.3, 9.1, false, true);
    expect([snapped.width % 1, snapped.height % 1]).toEqual([0, 0]);
  });

  it("moving layers out of a turned frame, grouping and ungrouping keep the picture", async () => {
    const store = new DocumentStore({ document: turnedDocument() });
    const pageId = store.current.manifest.pages[0]!.id.value;
    const before = await draw(store.current);
    const run = async (command: (input: { document: Document; pageId: string; sceneNodes: typeof before.nodes }) => HierarchyResult) => {
      const { nodes } = await draw(store.current);
      const result = command({ document: store.current, pageId, sceneNodes: nodes });
      if (!result.ok) throw new Error(result.message);
      expect(applyCanvasCommand(store, result.batch).ok).toBe(true);
      const { rgba } = await draw(store.current);
      let changed = 0;
      for (let i = 0; i < rgba.length; i += 4) if (rgba[i] !== before.rgba[i] || rgba[i + 1] !== before.rgba[i + 1] || rgba[i + 2] !== before.rgba[i + 2]) changed += 1;
      // Stored positions are rounded to a thousandth of a pixel: single edge pixels may flip.
      expect(changed).toBeLessThan(12);
      return result;
    };
    const grouped = await run((input) => groupSelectionCommand({ ...input, selection: ["round", "oval"], makeId: () => "grp" }));
    expect(grouped).toMatchObject({ selection: ["grp"] });
    await run((input) => ungroupSelectionCommand({ ...input, selection: ["grp"] }));
    await run((input) => reparentCommand({ ...input, ids: ["oval"], parentId: "root", index: 1 }));
    const oval = store.current.manifest.pages[0]!.nodes.find((n) => n.id.value === "oval")!;
    expect(oval.parent_id?.value).toBe("root");
    expect(oval.geometry.rotation).toBeCloseTo(50, 3);
  });
});
