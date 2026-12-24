// M5-04.01: the same scenes for every browser and for the Node reference.
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import { getStarterKit, type StarterKitId } from "../../src/kits/starterKits.ts";

export const WIDTHS = [390, 1440];

export interface SceneResult {
  scene: string;
  width: number;
  layers: number;
  /** SHA-256 of the raw pixels, and of every layer box rounded to 0.001 px. */
  pixels: string;
  boxes: string;
  samples: number;
  coldMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

function node(id: string, kind: Node["kind"], extra: Partial<Node>): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 24, height: 24, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
    semantic_role: null, ...extra,
  };
}

/** `count` layers: a column of rows, each row a frame of filled rectangles. Deterministic. */
export function gridDocument(count: number): Document {
  const none = { top: 4, right: 4, bottom: 4, left: 4 };
  const root = node("root", "frame", {
    geometry: { x: 0, y: 0, width: 390, height: 4000, rotation: 0 }, size_mode: ["fill", "fixed"],
    layout: { kind: "column", gap: 4, padding: none, align: "start" },
  });
  const nodes = [root];
  let row = root;
  for (let index = 1; index < count; index += 1) {
    if ((index - 1) % 10 === 0) {
      row = node(`row-${index}`, "frame", {
        parent_id: root.id, geometry: { x: 0, y: 0, width: 380, height: 32, rotation: 0 },
        size_mode: ["fill", "fixed"], layout: { kind: "row", gap: 4, padding: none, align: "start" },
      });
      root.children.push(row.id);
      nodes.push(row);
      continue;
    }
    const cell = node(`cell-${index}`, "rect", {
      parent_id: row.id, paint: { kind: "solid", r: (index * 37) % 256, g: (index * 91) % 256, b: 160, a: 255 },
    });
    row.children.push(cell.id);
    nodes.push(cell);
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("bench-doc"), project_id: parseId("bench-project"), title: "M5-04",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", revision: 1, active_branch: null,
      pages: [{ id: parseId("bench-page"), name: "Bench", nodes, ordered_root_ids: [root.id] }],
    },
    tokens: [],
    components: [],
  };
}

export function benchScenes(): [string, Document][] {
  const kits: StarterKitId[] = ["kit-saas", "kit-commerce", "kit-mobile"];
  return [
    ...kits.map((id): [string, Document] => [id, getStarterKit(id)!.document]),
    ["grid-500", gridDocument(500)],
    ["grid-5000", gridDocument(5000)],
  ];
}

async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data.slice();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function runScenes(wasm: Uint8Array, samples: number): Promise<SceneResult[]> {
  const renderer = await openRustRenderer(wasm);
  const results: SceneResult[] = [];
  try {
    for (const [scene, document] of benchScenes()) {
      for (const width of WIDTHS) {
        const height = Math.round((width * 9) / 16);
        const timed = () => {
          const start = performance.now();
          const projected = renderer.projectShapes(document, width, height);
          return { projected, ms: performance.now() - start };
        };
        const cold = timed();
        const times = Array.from({ length: samples }, () => timed().ms).sort((a, b) => a - b);
        const at = (share: number) => +times[Math.min(times.length - 1, Math.ceil(share * times.length) - 1)]!.toFixed(3);
        results.push({
          scene,
          width,
          layers: cold.projected.nodes.length,
          pixels: await sha256(cold.projected.rgba),
          boxes: await sha256(JSON.stringify(cold.projected.nodes.map((n) => [n.id, ...[n.x, n.y, n.width, n.height].map((v) => +v.toFixed(3))]))),
          samples,
          coldMs: +cold.ms.toFixed(3),
          p50Ms: at(0.5),
          p95Ms: at(0.95),
          maxMs: at(1),
        });
      }
    }
  } finally {
    renderer.dispose();
  }
  return results;
}
