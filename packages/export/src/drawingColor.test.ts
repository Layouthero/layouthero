// The color variable of a shape or a path. The canvas draws the drawing in the value of the variable, so the export
// must not write the color the layer happens to hold, and the drawing follows the modes as a box does.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind, type ExportResult } from "./index";

const node = (id: string, parent: string | null, children: string[], over: object = {}) => ({
  id: parseId(id), kind: "rect", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId), visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000],
  paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

const side = (id: string, [x, y]: number[], [u, v]: number[]) => ({ id, p0: { x, y }, c1: { x, y }, c2: { x: u, y: v }, p1: { x: u, y: v } });

function document(over: object = {}): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("prj"), title: "T", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [parseId("root")], nodes: [
        node("root", null, ["a"], { kind: "frame", paint: { kind: "none" }, geometry: { x: 0, y: 0, width: 400, height: 80, rotation: 0 } }),
        node("a", "root", [], { surface: { curves: [side("ab", [2, 2], [38, 2]), side("bc", [38, 2], [38, 38]), side("ca", [38, 38], [2, 2])] }, token_bindings: { fill: parseId("ink") }, ...over }),
      ] }],
      active_branch: null, revision: 1,
    },
    token_collections: [{ id: parseId("c"), name: "Theme", modes: [{ id: "light", name: "Light" }, { id: "night", name: "Night" }] }],
    tokens: [{ id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: { r: 20, g: 20, b: 120, a: 255 }, alias: null, collection: parseId("c"), mode_values: { night: { value: { r: 200, g: 60, b: 20, a: 255 } } } }],
    components: [],
  } as unknown as Document));
}

const all = (result: ExportResult) => result.files.map((file) => file.content).join("\n");

describe("a path whose color is a variable", () => {
  it("is drawn in the color of its layer, which names the variable, in HTML and Tailwind", () => {
    const html = all(exportHtml(document(), { format: "html" }));
    expect(html).toContain('fill="currentColor"');
    expect(html).not.toContain("rgb(1,2,3)");
    expect(html).toMatch(/\.lh-a \{[^}]*color: var\(--lh-token-ink\);/);
    const tailwind = all(exportTailwind(document()));
    expect(tailwind).toContain('fill="currentColor"');
    expect(tailwind).toMatch(/class="[^"]*text-lh-ink/);
  });

  it("is drawn in the value of the variable in React", () => {
    const react = all(exportReact(document(), { format: "react" }));
    // The drawing stands in the component as markup.
    expect(react).toContain('fill=\\"currentColor\\"');
    expect(react).toContain("rgb(20,20,120)");
    expect(react).not.toContain("rgb(1,2,3)");
  });

  it("keeps the share of the variable that the layer takes", () => {
    const html = all(exportHtml(document({ fill_color_opacity: 0.5 }), { format: "html" }));
    expect(html).toContain("color: color-mix(in srgb, var(--lh-token-ink) 50%, transparent);");
  });
});
