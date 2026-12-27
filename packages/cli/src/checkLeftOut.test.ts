// A layer that the engine does not draw is named by the design check, never a silent gap in its pictures.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { fromJson } from "@layouthero/core";
import { openRustRenderer, type RustRenderer } from "@layouthero/renderer";
import { runDesignCheck } from "./check";

vi.setConfig({ testTimeout: 60_000 });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
let engine: RustRenderer;
let dir: string;

beforeAll(async () => {
  engine = await openRustRenderer(new Uint8Array(fs.readFileSync(path.join(root, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-left-out-"));
});
afterAll(() => {
  engine.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("names a layer the engine left out, in the report and on the terminal", () => {
  const document = fromJson(fs.readFileSync(path.join(root, "examples/design-check/design.json"), "utf8"));
  const page = document.manifest.pages[0]!;
  const frame = page.nodes.find((node) => node.id.value === page.ordered_root_ids[0]!.value)!;
  const layer = page.nodes.find((node) => node.id.value === frame.children[0]!.value)!;
  // The engine as it answers about a layer with something it does not know.
  const lacking: RustRenderer = Object.assign(Object.create(engine), {
    projectShapes: (...args: Parameters<RustRenderer["projectShapes"]>) => {
      const scene = engine.projectShapes(...args);
      if (!scene.nodes.some((node) => node.id === layer.id.value)) return scene;
      return {
        ...scene,
        rgba: scene.rgba,
        nodes: scene.nodes.map((node) => (node.id === layer.id.value ? { ...node, painted: false } : node)),
        diagnostics: [...scene.diagnostics, { code: "UNSUPPORTED_FIELD", nodeId: layer.id.value, message: "" }],
      };
    },
  });
  const lines: string[] = [];
  const out = path.join(dir, "out");
  runDesignCheck({ document, assets: {}, engine: lacking }, ["--baseline", path.join(dir, "none"), "--out", out], (line) => lines.push(line));
  const report = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8"));
  expect(report.layers_not_drawn).toEqual([{ page: page.name, frame: frame.name, layer: layer.name }]);
  expect(lines).toContain("## Layers not in the pictures");
  expect(lines.join("\n")).toContain(`| ${page.name} | ${frame.name} | ${layer.name} |`);
});
