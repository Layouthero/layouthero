/**
 * @vitest-environment node
 */
// A picture at 2x is the picture at 1x twice as large, also for the lengths a text keeps besides its
// size: those of its ranges, the space between paragraphs, the indent and the gap of lists.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PINNED_FONT_ID, parseId, resolveInstance, type Component, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { buildPixelPreviewDocument } from "./pixelPreview.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const wasmPath = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.."), "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const [WIDTH, HEIGHT] = [260, 220];

/** A heading made larger by a range over two indented paragraphs, then a list with space between its items. */
const BODY = {
  characters: "Big head\nindented words\none\ntwo",
  font_size: 14,
  font_id: PINNED_FONT_ID,
  paragraph_spacing: 18,
  paragraph_indent: 24,
  list_spacing: 12,
  list_items: [{ paragraph: 2, kind: "bullet" }, { paragraph: 3, kind: "bullet" }],
  runs: [{ start: 0, end: 8, font_size: 34, underline: true, underline_thickness: 3, underline_offset: 5 }],
};
const BLACK: [number, number, number] = [0, 0, 0];

const text = () => layer("text", "Label", [10, 10, 240, 200], { rgb: BLACK, text: BODY } as unknown as Partial<Node>);

/** An instance whose text layer takes the body from an override, or from a variant of the component. */
function instanced(by: "override" | "variant"): Document {
  const root = layer("frame", "Root", [0, 0, 240, 200], { rgb: BLACK });
  root.paint = { kind: "solid", r: 0, g: 0, b: 0, a: 0 };
  const label = layer("text", "Label", [0, 0, 240, 200], {
    rgb: BLACK, inside: root.id.value, text: { characters: "x", font_size: 14, font_id: PINNED_FONT_ID },
  } as unknown as Partial<Node>);
  root.children = [label.id];
  const key = `${label.id.value}.text`;
  const component = {
    id: parseId("card"), name: "Card", root_node_id: root.id, nodes: [root, label], overrides_whitelist: [key],
    ...(by === "variant" ? { variant_axes: [{ name: "s", values: ["a"] }], variants: [{ combination: { s: "a" }, properties: { [key]: BODY } }] } : {}),
  } as unknown as Component;
  const instance = layer("instance", "Copy", [10, 10, 240, 200], { rgb: BLACK });
  instance.component_ref = component.id;
  if (by === "override") instance.overrides = { [key]: BODY };
  return documentOf("Instanced", [[instance]], [component]);
}

describe("a text at 2x", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  /** How much of each pixel is covered, at 1x; a larger picture is reduced by taking the mean of its squares. */
  function coverage(document: Document, factor: 1 | 2): number[] {
    const scene = renderer.projectShapes(buildPixelPreviewDocument(document, factor), WIDTH * factor, HEIGHT * factor);
    const out: number[] = [];
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        let sum = 0;
        for (let dy = 0; dy < factor; dy += 1) {
          for (let dx = 0; dx < factor; dx += 1) sum += scene.rgba[((y * factor + dy) * WIDTH * factor + x * factor + dx) * 4 + 3]!;
        }
        out.push(sum / (factor * factor));
      }
    }
    return out;
  }

  it.each([
    ["on the layer", documentOf("Plain", [[text()]])],
    ["set by an instance override", instanced("override")],
    ["set by a variant", instanced("variant")],
  ] as const)("%s, reduced by half, is the text at 1x", (_name, document) => {
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.kind === "instance");
    // The instance does show the body with all its lengths.
    if (instance) expect(resolveInstance(document, instance, "light").resolved_nodes.find((part) => part.node.kind === "text")!.node.text).toMatchObject(BODY);
    const [small, halved] = [coverage(document, 1), coverage(document, 2)];
    const inked = small.filter((value) => value > 128).length;
    expect(inked).toBeGreaterThan(500);
    // Edges of letters differ by the sampling; a length left at 1x moves or shrinks whole letters.
    const apart = small.filter((value, at) => Math.abs(value - halved[at]!) > 128).length;
    expect(apart / inked).toBeLessThan(0.05);
  });
});
