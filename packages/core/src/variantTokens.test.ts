// V5-F05 (0.3.2): a variable chooses the variant of an instance (`tokens.bindings.4`).
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseDocumentJson,
  parseId,
  resolveInstance,
  toJson,
  tokenUsage,
  validate,
  type Document,
  type Node,
  type Operation,
  type Token,
} from "./index";

const solid = (r: number) => ({ solid: { r, g: 0, b: 0, a: 255 } });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const token = (id: string, kind: Token["kind"]["kind"], value: unknown, extra: Partial<Token> = {}): Token => ({ id: parseId(id), name: id, kind: { kind } as Token["kind"], value, alias: null, ...extra });
const instance = (id: string, extra: Partial<Node> = {}) => node(id, { kind: "instance", component_ref: parseId("chip"), variant_tokens: { tone: "tone", wide: "wide" }, ...extra });

const document = (change: (doc: Document) => void = () => {}): Document => {
  const framed = node("framed", { modes: { brand: "b" }, children: [parseId("inside")] });
  const nodes = [instance("outside"), framed, instance("inside", { parent_id: parseId("framed") })];
  const combinations = ["primary", "secondary"].flatMap((tone) => ["off", "on"].map((wide) => ({ tone, wide })));
  const doc: Document = {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: [parseId("outside"), parseId("framed")] }], active_branch: null, revision: 1 },
    token_collections: [{ id: parseId("brand"), name: "brand", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
    tokens: [
      token("tone", "text", "primary", { collection: parseId("brand"), mode_values: { b: { value: "secondary" } } }),
      token("wide", "boolean", false, { collection: parseId("brand"), mode_values: { b: { value: true } } }),
      token("size", "number", 4),
    ],
    components: [{
      id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root")],
      variant_axes: [{ name: "tone", values: ["primary", "secondary"], default_value: "primary" }, { name: "wide", values: ["off", "on"], default_value: "off" }],
      variants: combinations.map((combination, index) => ({ combination, properties: { paint: solid(10 + index) } })),
    }],
  };
  change(doc);
  return doc;
};
const layer = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const shown = (doc: Document, id: string) => resolveInstance(doc, layer(doc, id), "light");
const read = (doc: Document) => {
  const parsed = parseDocumentJson(toJson(doc));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
};
const apply = (store: DocumentStore, ...operations: Operation[]) => store.applyBatch({ expected_revision: store.getRevision(), operations });

describe("a variable on a variant axis", () => {
  it("is written and read back", () => {
    const doc = read(document());
    expect(validate(doc).ok).toBe(true);
    expect(layer(doc, "outside").variant_tokens).toEqual({ tone: "tone", wide: "wide" });
  });

  it("chooses by the mode in force where the instance stands, and stores nothing", () => {
    const doc = document();
    expect(shown(doc, "outside").variant).toEqual({ tone: "primary", wide: "off" });
    expect(shown(doc, "inside").variant).toEqual({ tone: "secondary", wide: "on" });
    expect(shown(doc, "inside").resolved_nodes[0]!.effective_paint).toMatchObject({ r: 13 });
    expect(shown(doc, "inside").token_dependencies.map((id) => id.value)).toEqual(["tone", "wide"]);
    expect(layer(doc, "inside").variant).toBeUndefined();
  });

  it("leaves the stored variant when the component has no such value, and says so", () => {
    const doc = document((change) => { change.tokens[0]!.mode_values = { b: { value: "loud" } }; });
    const result = shown(doc, "inside");
    expect(result.variant).toEqual({ tone: "primary", wide: "on" });
    expect(result.diagnostics).toMatchObject([{ code: "invalid_variant", key: "tone", message: "variant 'tone' of 'Chip' has no value 'loud'" }]);
  });

  it.each([
    ["a number", (doc: Document) => { layer(doc, "outside").variant_tokens = { tone: "size" }; }, "needs a text or an on/off token"],
    ["a token that is not there", (doc: Document) => { layer(doc, "outside").variant_tokens = { tone: "gone" }; }, "unknown token gone"],
    ["a layer that is no instance", (doc: Document) => { layer(doc, "framed").variant_tokens = { tone: "tone" }; }, "only an instance"],
  ])("refuses %s", (_, change, said) => {
    const held = validate(document(change));
    expect(held.ok ? "accepted" : held.error.message).toContain(said);
  });

  it("goes when the variant of that axis is chosen by hand, in the same step", () => {
    const store = new DocumentStore({ document: document() });
    const made = apply(store, { kind: "SetInstanceVariant", instance_id: parseId("inside"), variant: { tone: "primary" } });
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(layer(store.getDocument(), "inside").variant_tokens).toEqual({ wide: "wide" });
    expect(shown(store.getDocument(), "inside").variant).toEqual({ tone: "primary", wide: "on" });
    store.undo();
    expect(layer(store.getDocument(), "inside").variant_tokens).toEqual({ tone: "tone", wide: "wide" });
  });

  it("is put on and taken off like any field of a layer", () => {
    const store = new DocumentStore({ document: document() });
    expect(apply(store, { kind: "UpdateNode", id: parseId("outside"), patch: { variant_tokens: null } }).ok).toBe(true);
    expect(layer(store.getDocument(), "outside").variant_tokens).toBeUndefined();
    expect(apply(store, { kind: "UpdateNode", id: parseId("outside"), patch: { variant_tokens: { tone: "tone" } } }).ok).toBe(true);
    expect(layer(store.getDocument(), "outside").variant_tokens).toEqual({ tone: "tone" });
  });

  it("counts as a use of the token", () => {
    const doc = document();
    expect(tokenUsage(doc, parseId("tone")).node_bindings).toMatchObject([{ property: "variant", variant_axis: "tone" }, { property: "variant", variant_axis: "tone" }]);
    const made = apply(new DocumentStore({ document: doc }), { kind: "DeleteToken", id: parseId("tone") });
    expect(made.ok ? "applied" : made.error.code).toBe("TOKEN_IN_USE");
  });
});

/** What both cores are asked and must answer; see `variant_tokens_parity.rs`. `WRITE_PARITY=1` records it. */
describe("the fixture for the native core", () => {
  const path = new URL("./__fixtures__/variant-tokens-parity.json", import.meta.url);
  const steps = [
    { kind: "DeleteToken", id: "tone" },
    { kind: "SetInstanceVariant", instance_id: "inside", variant: { tone: "primary" } },
    { kind: "UpdateNode", id: "outside", patch: { variant_tokens: null } },
    { kind: "UpdateNode", id: "outside", patch: { variant_tokens: { tone: "tone", wide: "wide" } } },
    { kind: "UpdateNode", id: "outside", patch: { variant: { wide: "on" } } },
  ];
  const asOperation = (raw: Record<string, unknown>) =>
    ({ ...raw, ...(raw.id ? { id: parseId(raw.id as string) } : {}), ...(raw.instance_id ? { instance_id: parseId(raw.instance_id as string) } : {}) }) as unknown as Operation;
  const answers = (doc: Document) =>
    Object.fromEntries(
      doc.manifest.pages[0]!.nodes
        .filter((item) => item.kind === "instance")
        .map((item) => {
          const result = shown(doc, item.id.value);
          return [item.id.value, { variant: result.variant, problems: result.diagnostics.map((entry) => entry.message), variant_tokens: item.variant_tokens ?? null, stored: item.variant ?? null }];
        }),
    );

  it("is what the web core answers", () => {
    const documents = [document(), document((change) => { change.tokens[0]!.mode_values = { b: { value: "loud" } }; })].map((doc) => JSON.parse(toJson(doc)) as unknown);
    const store = new DocumentStore({ document: document() });
    const record = {
      documents,
      shown: [document(), document((change) => { change.tokens[0]!.mode_values = { b: { value: "loud" } }; })].map(answers),
      steps: steps.map((operation) => {
        const made = apply(store, asOperation(operation));
        return made.ok ? { operation, after: answers(store.getDocument()) } : { operation, refused: made.error.code };
      }),
    };
    if (process.env.WRITE_PARITY) writeFileSync(path, `${JSON.stringify(record, null, 1)}\n`);
    expect(record).toEqual(JSON.parse(readFileSync(path, "utf8")));
  });
});
