// V5-F05 (0.3.1): collections, order, descriptions and scopes of tokens.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  parseDocumentJson,
  parseId,
  toJson,
  type Document,
  type Node,
  type Operation,
  type Token,
  type TokenBindingProperty,
  type TokenKind,
} from "./index";

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;

const node = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});

const token = (id: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, ...extra });

const emptyDocument = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-lib"), project_id: parseId("proj-lib"), title: "lib",
    created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
    pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

function apply(on: DocumentStore, operations: Operation[]): void {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

/** The message of a refused batch; the document must not change. */
function refusal(on: DocumentStore, operations: Operation[]): string {
  const before = toJson(on.getDocument());
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  expect(toJson(on.getDocument())).toBe(before);
  return result.ok ? "" : result.error.message;
}

function store(): DocumentStore {
  const made = new DocumentStore({ document: emptyDocument() });
  apply(made, [
    ...[token("a", "number", 1), token("b", "number", 2), token("c", "number", 3), token("ink", "color", "#112233")].map(
      (item): Operation => ({ kind: "CreateToken", token: item }),
    ),
    { kind: "CreateNode", node: node("box", "rect"), page_id: parseId("page-1") },
  ]);
  return made;
}

const names = (on: DocumentStore): string[] => on.getDocument().tokens.map((item) => item.id.value);
const bind = (property: TokenBindingProperty, tokenId: string | null): Operation => ({
  kind: "BindToken", node_id: parseId("box"), property, token_id: tokenId ? parseId(tokenId) : null,
});
const update = (id: string, patch: Extract<Operation, { kind: "UpdateToken" }>["patch"]): Operation => ({ kind: "UpdateToken", id: parseId(id), patch });
const collection = (id: string, name: string): Operation => ({ kind: "CreateTokenCollection", collection: { id: parseId(id), name } });

describe("collections of tokens", () => {
  it("keep their order and an empty one, and a deleted one leaves its tokens", () => {
    const on = store();
    apply(on, [collection("sizes", "Sizes"), collection("brand", "Brand"), update("a", { collection: parseId("sizes") })]);
    apply(on, [{ kind: "MoveTokenCollection", id: parseId("brand"), before: parseId("sizes") }]);
    expect(on.getDocument().token_collections?.map((item) => item.name)).toEqual(["Brand", "Sizes"]);
    apply(on, [{ kind: "UpdateTokenCollection", id: parseId("brand"), patch: { name: "Marka", description: "Signs" } }]);
    const read = parseDocumentJson(toJson(on.getDocument()));
    expect(read.ok && read.value.token_collections).toEqual([
      { id: parseId("brand"), name: "Marka", description: "Signs" },
      { id: parseId("sizes"), name: "Sizes" },
    ]);
    expect(read.ok && read.value.tokens[0]!.collection?.value).toBe("sizes");
    apply(on, [{ kind: "DeleteTokenCollection", id: parseId("sizes") }]);
    expect(names(on)).toContain("a");
    expect(on.getDocument().tokens[0]!.collection ?? null).toBeNull();
  });

  it("are refused when a name is empty, an id is taken or a token names one that is not there", () => {
    const on = store();
    apply(on, [collection("sizes", "Sizes")]);
    expect(refusal(on, [collection("sizes", "Again")])).toContain("sizes");
    expect(refusal(on, [collection("a", "Token id")])).toContain("a");
    expect(refusal(on, [collection("empty", " ")])).toMatch(/name/i);
    expect(refusal(on, [update("a", { collection: parseId("none") })])).toContain("none");
  });

  it("take many tokens in one step that one undo gives back", () => {
    const on = store();
    apply(on, [collection("sizes", "Sizes")]);
    apply(on, [update("a", { collection: parseId("sizes") }), update("b", { collection: parseId("sizes") })]);
    on.undo();
    expect(on.getDocument().tokens.filter((item) => item.collection)).toEqual([]);
    expect(on.getDocument().token_collections).toHaveLength(1);
  });
});

describe("the order of tokens", () => {
  it("is changed for many at once and kept", () => {
    const on = store();
    apply(on, [{ kind: "MoveTokens", ids: [parseId("c"), parseId("b")], before: parseId("a") }]);
    expect(names(on)).toEqual(["c", "b", "a", "ink"]);
    apply(on, [{ kind: "MoveTokens", ids: [parseId("c")], before: null }]);
    expect(names(on)).toEqual(["b", "a", "ink", "c"]);
    expect(refusal(on, [{ kind: "MoveTokens", ids: [parseId("a")], before: parseId("a") }])).not.toBe("");
    expect(refusal(on, [{ kind: "MoveTokens", ids: [parseId("zz")], before: null }])).toContain("zz");
    on.undo();
    on.undo();
    expect(names(on)).toEqual(["a", "b", "c", "ink"]);
  });
});

describe("descriptions and scopes", () => {
  it("are stored, cleared and read back", () => {
    const on = store();
    apply(on, [update("a", { description: "Width of a card", scopes: ["size", "spacing"] })]);
    const read = parseDocumentJson(toJson(on.getDocument()));
    expect(read.ok && read.value.tokens[0]).toMatchObject({ description: "Width of a card", scopes: ["size", "spacing"] });
    apply(on, [update("a", { description: null, scopes: null })]);
    expect(on.getDocument().tokens[0]).not.toHaveProperty("description");
    expect(on.getDocument().tokens[0]).not.toHaveProperty("scopes");
  });

  it("name only places that fit the kind of the token", () => {
    const on = store();
    expect(refusal(on, [update("a", { scopes: ["fill"] })])).toContain("fill");
    expect(refusal(on, [update("ink", { scopes: ["size"] })])).toContain("size");
    expect(refusal(on, [update("a", { scopes: [] })])).toMatch(/scope/i);
    expect(refusal(on, [update("a", { scopes: ["size", "size"] })])).toMatch(/scope/i);
    expect(refusal(on, [update("a", { description: "x".repeat(10_001) })])).toMatch(/description/i);
  });

  it("refuse a new use outside, say where the token may go, and leave a use that is there", () => {
    const on = store();
    apply(on, [bind("width", "a")]);
    apply(on, [update("a", { scopes: ["spacing"] }), update("b", { scopes: ["radius"] })]);
    // The use from before stays, through other changes and a reload.
    expect(on.getDocument().manifest.pages[0]!.nodes[0]!.token_bindings?.width?.value).toBe("a");
    expect(parseDocumentJson(toJson(on.getDocument())).ok).toBe(true);
    apply(on, [bind("width", "a")]);
    const message = refusal(on, [bind("height", "b")]);
    expect(message).toContain("'b'");
    expect(message).toContain("radius");
    expect(message).toContain("box");
    apply(on, [bind("radius", "b")]);
  });
});

describe("the feature of the list", () => {
  it("is named only when a collection, a description or a scope is there", () => {
    const on = store();
    const needs = () => computeRequiredFeatures(on.getDocument()).includes("tokens.library.1");
    expect(needs()).toBe(false);
    apply(on, [{ kind: "MoveTokens", ids: [parseId("c")], before: parseId("a") }]);
    expect(needs()).toBe(false);
    for (const patch of [{ description: "d" }, { scopes: ["size" as const] }]) {
      apply(on, [update("a", patch)]);
      expect(needs()).toBe(true);
      on.undo();
    }
    apply(on, [collection("sizes", "Sizes")]);
    expect(needs()).toBe(true);
  });
});
