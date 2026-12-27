// 0.3.6: status messages name values in words, never by id or dotted key.
import { describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node } from "@layouthero/core";
import { translate } from "../i18n/index.ts";
import { keyInWords, valueWords } from "./pushWords.ts";

const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate("pl", key, params);

const layer = (id: string, name: string, kind: Node["kind"], parent: string | null, children: string[], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});

function makeDocument(): { document: Document; component: Component } {
  const chip: Component = {
    id: parseId("tpl-1234abcd-chip"), name: "Chip", root_node_id: parseId("tpl-1234abcd-chip-box"),
    nodes: [layer("tpl-1234abcd-chip-box", "Chip box", "rect", null, [])],
    overrides_whitelist: ["tpl-1234abcd-chip-box.paint"],
  };
  const component: Component = {
    id: parseId("tpl-1234abcd-card"), name: "Card", root_node_id: parseId("tpl-1234abcd-root"),
    nodes: [
      layer("tpl-1234abcd-root", "Card root", "frame", null, ["tpl-1234abcd-box", "tpl-1234abcd-inner"]),
      layer("tpl-1234abcd-box", "Box", "rect", "tpl-1234abcd-root", []),
      layer("tpl-1234abcd-inner", "Inner", "instance", "tpl-1234abcd-root", [], { component_ref: parseId("tpl-1234abcd-chip") }),
    ],
    overrides_whitelist: ["tpl-1234abcd-box.paint"],
    properties: [{ id: "tpl-1234abcd-title", name: "Title", type: "text", default: "Hi", targets: ["tpl-1234abcd-box.text.characters"] }],
  };
  const document: Document = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [], nodes: [] }],
    },
    tokens: [], components: [component, chip],
  };
  return { document, component };
}

describe("keyInWords", () => {
  it("names a flat layer field by layer name, not by id", () => {
    const { document, component } = makeDocument();
    expect(keyInWords(t, document, component, "tpl-1234abcd-box.paint")).toBe("Kolor warstwy Box");
  });

  it("names a nested field from the outside in", () => {
    const { document, component } = makeDocument();
    expect(keyInWords(t, document, component, "tpl-1234abcd-inner/tpl-1234abcd-chip-box.paint")).toBe("Kolor warstwy Inner › Chip box");
  });

  it("names the main layer for a key without a layer, flat and nested", () => {
    const { document, component } = makeDocument();
    expect(keyInWords(t, document, component, "surface.fills")).toBe("Wypełnienia warstwy Card root");
    expect(keyInWords(t, document, component, "paint")).toBe("Kolor warstwy Card root");
    expect(keyInWords(t, document, component, "tpl-1234abcd-inner/paint")).toBe("Kolor warstwy Inner › Chip box");
  });

  it("names a property by its name", () => {
    const { document, component } = makeDocument();
    expect(keyInWords(t, document, component, "tpl-1234abcd-title")).toBe("Właściwość Title");
  });

  it("never shows an id or a dotted key for an unknown layer or field", () => {
    const { document, component } = makeDocument();
    for (const key of ["tpl-1234abcd-ghost.paint", "tpl-1234abcd-box.some_unknown_field", "tpl-1234abcd-ghost/tpl-1234abcd-chip-box.paint"]) {
      const spoken = keyInWords(t, document, component, key);
      expect(spoken).not.toContain("tpl-");
      expect(spoken).not.toMatch(/[a-z_]+\.[a-z_]+/);
    }
  });

  it("valueWords names a preview value without ids", () => {
    expect(valueWords(t, { key: "tpl-1234abcd-inner/tpl-1234abcd-chip-box.paint", kind: "layer", layerNames: ["Inner", "Chip box"], suffix: "paint" })).toBe("Kolor warstwy Inner › Chip box");
  });
});
