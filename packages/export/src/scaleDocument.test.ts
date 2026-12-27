// The scaled copy of a document is made here, for the editor and for anything else that draws one. What a number
// variable gives a length is scaled with the rest.
import { describe, expect, it } from "vitest";
import { boundNode, FORMAT_VERSION, parseId, resolveNodeLayout, validate, type Document, type Node, type Token } from "@layouthero/core";
import { scaledDocument } from "./index";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const number = (id: string, value: number, dark: number): Token => ({ id: parseId(id), name: id, kind: { kind: "number" }, value, alias: null, modes: { dark } });

function given(): Document {
  const nodes = [
    node("plain", { layout: { kind: "column", gap: 1, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: { width: parseId("w"), gap: parseId("space") } }),
  ];
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens: [number("w", 240, 300), { ...number("space", 8, 16), kind: { kind: "spacing" } }],
    components: [],
  } as unknown as Document;
}

const layer = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const seen = (document: Document, id: string, theme: "light" | "dark") => boundNode(document, layer(document, id), theme);

describe("a scaled copy of a document", () => {
  it("scales what variables give, in both themes", () => {
    const read = validate(given());
    expect(read.ok ? "" : read.error.message).toBe("");

    const twice = scaledDocument(given(), 2);
    expect(seen(twice, "plain", "light").geometry.width).toBe(480);
    expect(seen(twice, "plain", "dark").geometry.width).toBe(600);
    expect(resolveNodeLayout(twice, layer(twice, "plain"), "light")).toMatchObject({ gap: 16 });
    expect(resolveNodeLayout(twice, layer(twice, "plain"), "dark")).toMatchObject({ gap: 32 });
    expect(validate(twice).ok).toBe(true);
  });

  it("leaves the document given as it was, and at scale 1 gives it back", () => {
    const document = given();
    scaledDocument(document, 2);
    expect(document).toEqual(given());
    expect(scaledDocument(document, 1)).toBe(document);
  });
});
