// V5-F04: both cores accept and refuse the same paint fields. The Rust core reads the same table.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/paint-field-cases.json";
import { fromJson } from "./index";

const text = { characters: "Words", font_size: 16, font_id: "noto-sans-latin-400", line_height: 20, letter_spacing: 0, font_weight: 400, align: "left" };

const load = (kind: string, keys: object) =>
  fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1, document_id: "d", project_id: "p", title: "T", created_at: "0", updated_at: "0", artwork_theme: "light", active_branch: null, revision: 1,
        pages: [{
          id: "page", name: "Page", ordered_root_ids: ["n"],
          nodes: [{
            id: "n", kind, name: "n", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
            layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
            ...(kind === "text" ? { text } : {}), ...keys,
          }],
        }],
      },
      tokens: [], components: [],
    }),
  );

describe("paint fields, the same in both cores", () => {
  it.each(cases)("$name", ({ kind, keys, ok }) => {
    if (ok) expect(() => load(kind, keys)).not.toThrow();
    else expect(() => load(kind, keys)).toThrow();
  });
});
