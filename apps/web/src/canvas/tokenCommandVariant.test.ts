// V5-F05 (0.3.2): "delete and detach" of a variable that chooses a variant leaves the instance as it is seen.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, resolveInstance, type Document, type Node, type Token } from "@layouthero/core";
import { deleteTokenCommand } from "./tokenCommand.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const tone: Token = { id: parseId("tone"), name: "tone", kind: { kind: "text" }, value: "secondary", alias: null };
const wide: Token = { id: parseId("wide"), name: "wide", kind: { kind: "boolean" }, value: true, alias: null };
const instance = (id: string, extra: Partial<Node> = {}) => node(id, { kind: "instance", component_ref: parseId("chip"), variant_tokens: { tone: "tone", wide: "wide" }, ...extra });

const document = (): Document => {
  const nodes = [instance("one")];
  const combinations = ["primary", "secondary"].flatMap((t) => ["off", "on"].map((w) => ({ tone: t, wide: w })));
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: [parseId("one")] }], active_branch: null, revision: 1 },
    tokens: [tone, wide],
    components: [
      {
        id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root")],
        variant_axes: [{ name: "tone", values: ["primary", "secondary"], default_value: "primary" }, { name: "wide", values: ["off", "on"], default_value: "off" }],
        variants: combinations.map((combination, index) => ({ combination, properties: { paint: { solid: { r: 10 + index, g: 0, b: 0, a: 255 } } } })),
      },
      { id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), overrides_whitelist: [], nodes: [node("card-root", { children: [parseId("inner")] }), instance("inner", { parent_id: parseId("card-root") })] },
    ],
  };
};

describe("deleting a variable that chooses a variant", () => {
  const result = deleteTokenCommand({ document: document(), id: "tone", detach: true });
  if (!result.ok) throw new Error(result.message);
  const store = new DocumentStore({ document: document() });
  const made = store.applyBatch(result.batch);
  const after = store.getDocument() as Document;

  it("is applied", () => {
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(after.tokens.map((item) => item.name)).toEqual(["wide"]);
  });

  it.each([["a page", () => after.manifest.pages[0]!.nodes[0]!], ["a component", () => after.components[1]!.nodes[1]!]])(
    "keeps the variant of an instance on %s, and the variable of the other axis",
    (_, at) => {
      expect(at().variant).toMatchObject({ tone: "secondary" });
      expect(at().variant_tokens).toEqual({ wide: "wide" });
      expect(resolveInstance(after, at()).variant).toEqual({ tone: "secondary", wide: "on" });
    },
  );
});
