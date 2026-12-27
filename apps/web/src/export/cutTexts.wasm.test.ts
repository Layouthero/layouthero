/**
 * @vitest-environment node
 */
// `cutTextsOf` asks the real engine whether a limited text is cut at the size it has, and the exporter
// drops the clamp for one that is not.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { parseId, type Component, type Node, type TextBody } from "@layouthero/core";
import { cutTextsOf, exportHtml } from "@layouthero/export";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath } from "./layoutBoxes.test.util.ts";

const wasmReady = fs.existsSync(wasmPath) || process.env.CI ? true : false;
const describeWasm = wasmReady ? describe : describe.skip;

const text = (id: string, parent: string | null, characters: string, over: Partial<Node> = {}, fields: Record<string, unknown> = {}): Node =>
  boxNode(id, parent, [], {
    kind: "text",
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    paint: { kind: "solid", r: 20, g: 20, b: 30, a: 255 },
    text: { characters, font_id: "inter-regular-4.0", font_size: 16, line_height: 24, ...fields } as TextBody,
    ...over,
  });

const component: Component = {
  id: parseId("comp-clip"),
  name: "Clip",
  root_node_id: parseId("tpl-root"),
  nodes: [
    boxNode("tpl-root", null, ["tpl-text"], { geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } }),
    text("tpl-text", "tpl-root", "A long text inside a component that wraps and wraps past the limit of one line", {}, { line_limit: 1 }),
  ],
  overrides_whitelist: [],
};

const document = () => {
  const doc = boxDocument([
    boxNode("root", null, ["cut", "exact", "uncut", "inst"], { geometry: { x: 0, y: 0, width: 400, height: 400, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } }),
    text("cut", "root", "The quick brown fox jumps over the lazy dog and then runs through the tall grass near the river", {}, { line_limit: 2 }),
    text("exact", "root", "One\nTwo\nThree", {}, { line_limit: 3 }),
    text("uncut", "root", "Short", {}, { line_limit: 3 }),
    boxNode("inst", "root", [], { kind: "instance", component_ref: parseId("comp-clip"), geometry: { x: 0, y: 200, width: 200, height: 100, rotation: 0 } }),
  ]);
  doc.components = [component];
  return doc;
};

describeWasm("cutTextsOf with the real engine", () => {
  it("says whether each limited text is cut, including inside an instance", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const cut = cutTextsOf(document(), renderer);
      expect(cut).toMatchObject({ cut: true, exact: false, uncut: false, "inst__tpl-text": true });
    } finally {
      renderer.dispose();
    }
  });

  it("drops the clamp of an uncut list, and keeps it for a cut text", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    let cut: Record<string, boolean>;
    try {
      cut = cutTextsOf(document(), renderer);
    } finally {
      renderer.dispose();
    }
    const html = exportHtml(document(), { format: "html", cutTexts: cut }).files.find((file) => file.path.endsWith(".html"))!.content;
    expect(html).not.toMatch(/\.lh-exact__c \{/);
    expect(html).toMatch(/\.lh-cut__c \{[^}]*-webkit-line-clamp: 2;/s);
    expect(html.slice(html.indexOf('lh-id-exact'), html.indexOf('lh-id-uncut'))).not.toContain('__c');
  });

  it("measures a text with the modes named above it", async () => {
    const size = parseId("size");
    const collection = parseId("density");
    const words = "Seven words that fit on two lines";
    const bound = (id: string, parent: string) => text(id, parent, words, { token_bindings: { font_size: size } } as Partial<Node>, { line_limit: 2 });
    const frame = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}) =>
      boxNode(id, parent, children, { geometry: { x: 0, y: 0, width: 400, height: 400, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, ...over });
    const doc = boxDocument([
      frame("root", null, ["small", "large"]),
      frame("small", "root", ["in-small"]),
      frame("large", "root", ["in-large"], { modes: { density: "big" } } as Partial<Node>),
      bound("in-small", "small"),
      bound("in-large", "large"),
    ]);
    doc.token_collections = [{ id: collection, name: "Density", modes: [{ id: "normal", name: "Normal" }, { id: "big", name: "Big" }] }];
    doc.tokens = [{ id: size, name: "Size", kind: { kind: "number" }, value: 14, alias: null, collection, mode_values: { big: { value: 40 } } }] as unknown as typeof doc.tokens;
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      expect(cutTextsOf(doc, renderer)).toEqual({ "in-small": false, "in-large": true });
    } finally {
      renderer.dispose();
    }
  });
});
