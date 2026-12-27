// V5-F05: both cores give the same layers for the same variables. `variables_parity.rs` of the
// native core reads this file too.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boundNode, parseDocumentJson, resolveInstance, resolveNodePaint, type ArtworkTheme, type Document, type Node } from "./index";

const FILE = new URL("./__fixtures__/variables-parity.json", import.meta.url);
const TEXT_KEYS = ["characters", "font_size", "font_id", "line_height", "letter_spacing", "paragraph_spacing", "paragraph_indent", "list_items", "runs"] as const;

/** What a variable can set on a layer, as it is seen. */
function seen(node: Node): Record<string, unknown> {
  const text = node.text as unknown as Record<string, unknown> | undefined;
  return {
    id: node.id.value, visible: node.visible, width: node.geometry.width, height: node.geometry.height, min: node.min, max: node.max,
    ...(node.opacity != null ? { opacity: node.opacity } : {}),
    ...(node.geometry.rotation ? { rotation: node.geometry.rotation } : {}),
    ...(node.surface?.fills ? { fills: node.surface.fills } : {}),
    ...(node.surface?.strokes ? { strokes: node.surface.strokes } : {}),
    ...(node.surface?.shadows ? { shadows: node.surface.shadows } : {}),
    ...(text ? { text: Object.fromEntries(TEXT_KEYS.filter((key) => text[key] !== undefined && text[key] !== null).map((key) => [key, text[key]])) } : {}),
  };
}

function view(document: Document, theme: ArtworkTheme) {
  const layers = document.manifest.pages[0]!.nodes;
  return {
    // The paint of a layer that takes its fill from a variable, factor and all.
    paints: Object.fromEntries(layers.filter((node) => node.token_bindings?.fill).map((node) => [node.id.value, resolveNodePaint(document, node, theme)])),
    layers: layers.map((node) => seen(boundNode(document, node, theme))),
    instances: Object.fromEntries(layers.filter((node) => node.kind === "instance").map((node) =>
      [node.id.value, resolveInstance(document, node, theme).resolved_nodes.map((part) => seen(part.node))])),
  };
}

describe("variables in both cores", () => {
  const file = JSON.parse(readFileSync(FILE, "utf8")) as { document: unknown; expected?: unknown };
  const parsed = parseDocumentJson(JSON.stringify(file.document));

  it("gives the recorded layers in both modes", () => {
    if (!parsed.ok) throw new Error(parsed.error.message);
    const got = { light: view(parsed.value, "light"), dark: view(parsed.value, "dark") };
    if (process.env.VARIABLES_PARITY_WRITE) writeFileSync(FILE, `${JSON.stringify({ document: file.document, expected: got }, null, 2)}\n`);
    else expect(got).toEqual(file.expected);
  });
});
