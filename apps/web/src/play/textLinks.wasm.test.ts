/**
 * @vitest-environment node
 *
 * The picture of a frame in Play comes with the places of the links of its texts, from the real engine.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromJson, parseId, type Component, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { rasterizeFrame } from "./framePreview.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixture = path.join(repoDir, "packages/core/src/__fixtures__/v41-text-runs/text-runs.json");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

withWasm("links of a text in Play", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  it("has the box of a link over its letters", async () => {
    const document = fromJson(fs.readFileSync(fixture, "utf8"));
    const result = await rasterizeFrame({ document, frameId: "frame", renderer });
    if (!result.ok) throw new Error(result.error);
    const links = result.raster.textLinks ?? [];
    expect(links.map((link) => [link.nodeId, link.url])).toEqual([["latin", "https://example.com/docs"]]);
    const [link] = links;
    // Inside the layer "latin" (16, 16, 328 × 64), a part of one line.
    expect(link!.x).toBeGreaterThan(16);
    expect(link!.x + link!.width).toBeLessThanOrEqual(344);
    expect(link!.y).toBeGreaterThanOrEqual(16);
    expect(link!.y + link!.height).toBeLessThanOrEqual(80);
    expect(link!.width).toBeGreaterThan(20);
    expect(link!.width).toBeLessThan(80);
  });

  // The link of a layer inside an instance lies where the engine draws that layer, not where the component's
  // authored coordinates, scaled by the size of the instance, would put it.
  describe("a layer link inside an instance", () => {
    const row = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } as Node["layout"];
    const to = { link: { to: "https://example.org/in" } };
    // A row of a spacer and a nested group that holds the link.
    const flow = (): Component => {
      const nodes = [
        layer("frame", "flow", [0, 0, 200, 100], { layout: row }),
        layer("rect", "flow-space", [0, 0, 60, 40], { inside: "flow" }),
        layer("frame", "flow-group", [0, 0, 80, 60], { inside: "flow" }),
        layer("rect", "flow-btn", [20, 30, 40, 20], { inside: "flow-group", rgb: [10, 160, 60], ...to }),
      ];
      link(nodes);
      return { id: parseId("flow-component"), name: "Flow", root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] };
    };
    // A layer pinned near the right edge, partly outside the component: the instance cuts it.
    const edge = (): Component => {
      const nodes = [
        layer("frame", "edge", [0, 0, 200, 100]),
        layer("rect", "edge-btn", [180, 20, 60, 30], { inside: "edge", rgb: [10, 160, 60], ...to }),
        layer("text", "edge-words", [10, 60, 180, 24], { inside: "edge", rgb: [20, 20, 20], text: { ...words("Read the docs").text, runs: [{ start: 9, end: 13, link: "https://example.org/text" }] } as Node["text"] }),
      ];
      link(nodes);
      return { id: parseId("edge-component"), name: "Edge", root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [] };
    };
    function link(nodes: Node[]) {
      for (const node of nodes) if (node.parent_id) nodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
    }
    const instance = (name: string, component: string, box: [number, number, number, number], rotation = 0) =>
      layer("instance", name, box, { inside: "home", component_ref: parseId(component), geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation } });

    const linksOf = async () => {
      const document = documentOf("Cards", [[
        layer("frame", "home", [0, 0, 800, 600], { rgb: [255, 255, 255] }),
        instance("flow-1", "flow-component", [0, 0, 200, 100]),
        instance("edge-wide", "edge-component", [0, 200, 400, 200]),
        instance("flow-turned", "flow-component", [500, 100, 200, 100], 180),
        instance("edge-narrow", "edge-component", [0, 450, 200, 100]),
      ]], [flow(), edge()]);
      document.manifest.required_features = ["links.site.1", "text.runs.1"];
      const result = await rasterizeFrame({ document, frameId: "home", renderer });
      if (!result.ok) throw new Error(result.error);
      return result.raster;
    };
    const at = (links: ReadonlyArray<{ nodeId: string; x: number; y: number; width: number; height: number }>, nodeId: string) =>
      links.filter((item) => item.nodeId === nodeId).map(({ x, y, width, height }) => [x, y, width, height].map(Math.round));

    it("follows auto layout and nested groups, stretch, turn and the instance's clip", async () => {
      const links = (await linksOf()).layerLinks ?? [];
      // The row puts the group at 80, 10; the layer stands 20, 30 inside it.
      expect(at(links, "flow-1")).toEqual([[100, 40, 40, 20]]);
      // A wider instance does not stretch a pinned layer.
      expect(at(links, "edge-wide")).toEqual([[180, 220, 60, 30]]);
      // In the narrow one the component's frame cuts what reaches past it.
      expect(at(links, "edge-narrow")).toEqual([[180, 470, 20, 30]]);
      // Turned half a turn about the middle of the instance, (600, 150): 100..140 becomes 60..100 from its left, 40..60 stays.
      expect(at(links, "flow-turned")).toEqual([[560, 140, 40, 20]]);
    });

    it("takes an instance's own change of an inner link, and its removal", async () => {
      const urlsWith = async (link: unknown) => {
        const document = documentOf("Cards", [[layer("frame", "home", [0, 0, 800, 600], { rgb: [255, 255, 255] }), layer("instance", "flow-1", [0, 0, 200, 100], { inside: "home", component_ref: parseId("flow-component"), overrides: { "flow-btn.link": link } })]], [{ ...flow(), overrides_whitelist: ["flow-btn.link"] }]);
        document.manifest.required_features = ["links.site.1"];
        const result = await rasterizeFrame({ document, frameId: "home", renderer });
        if (!result.ok) throw new Error(result.error);
        return (result.raster.layerLinks ?? []).map((entry) => entry.url);
      };
      expect(await urlsWith(null)).toEqual([]);
      expect(await urlsWith({ to: "https://example.org/other" })).toEqual(["https://example.org/other"]);
    });

    it("has the boxes of the text links inside instances", async () => {
      const links = (await linksOf()).textLinks ?? [];
      const box = links.find((item) => item.nodeId === "edge-wide")!;
      expect(box.url).toBe("https://example.org/text");
      expect(box.x).toBeGreaterThan(10);
      expect(box.y).toBeGreaterThanOrEqual(260);
      expect(box.y + box.height).toBeLessThanOrEqual(284);
    });
  });
});
