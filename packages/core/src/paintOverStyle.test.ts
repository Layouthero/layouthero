// A copy's own color is seen although the layer of the component draws fills, its own or those of a saved style; Rust reads the
// same file in `paint_over_style.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocumentJson, resolveInstance } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/paint-over-style.json", import.meta.url), "utf8")) as { document: unknown };

describe("a color of a copy over a saved style", () => {
  it.each(["box", "flat"])("leaves no fill in front of it, on the layer %s", (layer) => {
    const parsed = parseDocumentJson(JSON.stringify(file.document));
    if (!parsed.ok) throw parsed.error;
    const instance = parsed.value.manifest.pages[0]!.nodes[0]!;
    const box = resolveInstance(parsed.value, instance, "light").resolved_nodes.find((item) => item.template_node_id.value === layer)!;
    expect(box.effective_paint).toEqual({ kind: "solid", r: 0, g: 0, b: 250, a: 255 });
    expect(box.node.surface?.fills ?? []).toEqual([]);
    expect(box.node.style ?? null).toBeNull();
  });
});
