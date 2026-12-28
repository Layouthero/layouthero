// What the screen offers for an instance of a new component must be what the core takes: every section
// that is on, on every kind of layer, on the main layer, inside it and one component deeper.
import { expect, it } from "vitest";
import { PINNED_FONT_ID, defaultOverrideKeys, lookSectionsForLayer, parseId, validateOverrideEntry, type Component, type Node, type SavedStyle } from "./index";

const layer = (id: string, kind: string, parent: string | null, extra: Record<string, unknown> = {}): Node =>
  ({
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: kind === "image" ? "aa" : null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Word", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
    ...extra,
  }) as unknown as Node;

const KINDS = ["frame", "rect", "ellipse", "text", "image", "line", "path"];
const colour = { kind: "solid", r: 1, g: 2, b: 3, a: 255 };
const fill = { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } };
const VALUES: Record<string, unknown> = {
  "text.characters": "Other", "text.font_size": 20, "text.align": "center", "text.line_height": 30, "text.letter_spacing": 2, "text.language": "ja",
  style: "look", effect_style: "glow", paint: colour, "surface.fills": [fill],
  "surface.strokes": [{ id: "s-1", visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 1, g: 2, b: 3, a: 255 } }],
  "surface.shadows": [{ id: "s", visible: true, kind: "outer", offset_x: 0, offset_y: 1, blur: 2, spread: 0, color: { r: 0, g: 0, b: 0, a: 90 } }],
  "surface.blur": { kind: "layer", radius: 2 }, "surface.more_blur": [{ kind: "layer", radius: 3 }], asset_ref: "bb", visible: false,
};
const styles = [{ id: parseId("look"), name: "Look", kind: "appearance", fills: [fill] }, { id: parseId("glow"), name: "Glow", kind: "effects", shadows: [] }] as unknown as SavedStyle[];

const made = (name: string, nodes: Node[]): Component =>
  ({ id: parseId(name), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: defaultOverrideKeys(nodes, nodes[0]!.id.value) }) as Component;

it.each(KINDS)("takes every value the screen offers with a %s as the main layer", (kind) => {
  const root = kind === "frame" ? KINDS.map((item) => layer(`in-${item}`, item, "root")) : [];
  const chip = made("chip", [layer("root", kind, null), ...root]);
  const card = made("card", [layer("card-root", "frame", null), layer("use", "instance", "card-root", { component_ref: parseId("chip") })]);
  const refused: string[] = [];
  let asked = 0;
  for (const node of chip.nodes) {
    for (const section of lookSectionsForLayer(chip, node.id.value)) {
      if (!section.editable) {
        expect(section.id, `${section.id} of ${node.id.value} is off in a new component`).toBe("shown");
        continue;
      }
      section.fullKeys.forEach((key, index) => {
        const value = VALUES[section.keys[index]!];
        expect(value, section.keys[index]).toBeDefined();
        const flat = validateOverrideEntry(chip, key, value, [], [chip, card], {}, styles);
        const nested = validateOverrideEntry(card, `use/${key}`, value, [], [chip, card], {}, styles);
        asked += 2;
        if (!flat.ok) refused.push(`${key}: ${flat.error}`);
        if (!nested.ok) refused.push(`use/${key}: ${nested.error}`);
      });
    }
  }
  expect(refused).toEqual([]);
  expect(asked).toBeGreaterThan(10);
});
