// V5-F05 (0.3.1): what the list of all tokens holds and what changing many of them at once does.
import { describe, expect, it, vi } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node, type Operation, type Token, type TokenKind } from "@layouthero/core";
import { NO_FILTER, deleteTokens, duplicateTokens, moveByOne, moveToCollection, setScopes, sharedScopes, tokenSections, tokenUses, type TokenGroup } from "./allTokens.ts";
import type { TokenCommandResult } from "./tokenCommand.ts";

const token = (id: string, name: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...extra });
const node = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function store(): DocumentStore {
  const made = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0",
        pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  apply(made, {
    ok: true,
    batch: {
      expected_revision: 1,
      operations: [
        { kind: "CreateTokenCollection", collection: { id: parseId("brand"), name: "Brand" } },
        { kind: "CreateTokenCollection", collection: { id: parseId("spare"), name: "Spare" } },
        ...[
          token("a", "card.header.title.width", "number", 1, { collection: parseId("brand") }),
          token("b", "card.gap", "number", 2, { collection: parseId("brand") }),
          token("c", "card.header.height", "number", 3, { collection: parseId("brand") }),
          token("d", "loose", "color", { r: 1, g: 2, b: 3, a: 255 }, { description: "the accent of the sale" }),
          token("e", "card.padding", "number", 5, { collection: parseId("brand") }),
        ].map((item): Operation => ({ kind: "CreateToken", token: item })),
        { kind: "CreateNode", page_id: parseId("page-1"), node: node("box") },
        { kind: "BindToken", node_id: parseId("box"), property: "width", token_id: parseId("a") },
      ],
    },
  });
  return made;
}
function apply(on: DocumentStore, built: TokenCommandResult): void {
  if (!built.ok) throw new Error(built.message);
  const result = on.applyBatch({ ...built.batch, expected_revision: on.getRevision() });
  if (!result.ok) throw new Error(result.error.message);
}
const names = (document: Document): string[] => document.tokens.map((item) => item.name);
const lines = (group: TokenGroup, level = 0): string[] => [
  ...(group.label ? [`${"  ".repeat(level - 1)}[${group.label}]`] : []),
  ...group.tokens.map((item) => `${"  ".repeat(level)}${item.name}`),
  ...group.groups.flatMap((child) => lines(child, level + 1)),
];
const list = (document: Document, filter = NO_FILTER) =>
  tokenSections(document, filter, tokenUses(document), () => "").map((section) => ({ name: section.collection?.name ?? null, count: section.count, lines: lines(section.root) }));

describe("the list of all tokens", () => {
  it("stands in collections in their order, then the rest, with groups inside groups", () => {
    expect(list(store().getDocument())).toEqual([
      { name: "Brand", count: 4, lines: ["[card]", "  card.gap", "  card.padding", "  [header]", "    card.header.height", "    [title]", "      card.header.title.width"] },
      { name: "Spare", count: 0, lines: [] },
      { name: null, count: 1, lines: ["loose"] },
    ]);
  });

  it("is searched in names and descriptions, and filtered by kind and use", () => {
    const document = store().getDocument();
    expect(list(document, { ...NO_FILTER, query: "sale" }).map((section) => section.count)).toEqual([1]);
    expect(list(document, { ...NO_FILTER, kind: "color" }).map((section) => section.name)).toEqual([null]);
    expect(list(document, { ...NO_FILTER, only: "unused" }).map((section) => section.count)).toEqual([3, 1]);
    expect(list(document, { ...NO_FILTER, only: "outside" })).toEqual([]);
  });

  it("counts a token that a copy gives to a property of its component", () => {
    const document = store().getDocument() as Document;
    const uses = tokenUses({
      ...document,
      tokens: [token("words", "words", "text", "Hi", { scopes: ["typeface"] }), token("on", "on", "boolean", true)],
      manifest: { ...document.manifest, pages: [{ ...document.manifest.pages[0]!, nodes: [node("copy", { kind: "instance", overrides: { p1: { token_id: "words" }, "inner/p2": { token_id: "on" } } })] }] },
    });
    expect([...uses.get("words")!.layers]).toEqual(["copy"]);
    expect([...uses.get("words")!.outside], "a text of a property is content").toEqual(["copy"]);
    expect([...uses.get("on")!.layers]).toEqual(["copy"]);
  });

  it("counts the layers, and those that use a token outside its scope", () => {
    const on = store();
    apply(on, setScopes(on.getDocument(), new Set(["a"]), ["spacing"]));
    const use = tokenUses(on.getDocument()).get("a")!;
    expect([...use.layers]).toEqual(["box"]);
    expect([...use.outside]).toEqual(["box"]);
    expect(list(on.getDocument(), { ...NO_FILTER, only: "outside" }).map((section) => section.count)).toEqual([1]);
    expect(sharedScopes(on.getDocument(), new Set(["a", "d"]))).toEqual([]);
    expect(sharedScopes(on.getDocument(), new Set(["a", "b"]))).toContain("opacity");
  });

  it("moves the chosen ones one row within their group, in one step", () => {
    const on = store();
    apply(on, moveByOne(on.getDocument(), new Set(["e"]), -1));
    expect(list(on.getDocument())[0]!.lines.slice(0, 3)).toEqual(["[card]", "  card.padding", "  card.gap"]);
    apply(on, moveByOne(on.getDocument(), new Set(["e"]), 1));
    expect(list(on.getDocument())[0]!.lines.slice(0, 3)).toEqual(["[card]", "  card.gap", "  card.padding"]);
    const last = moveByOne(on.getDocument(), new Set(["e"]), 1);
    expect(last.ok && last.batch.operations).toEqual([]);
  });

  it("moves many into a collection and copies them right after themselves", () => {
    const on = store();
    apply(on, moveToCollection(on.getDocument(), new Set(["a", "b", "d"]), "spare"));
    expect(list(on.getDocument())[1]!.count).toBe(3);
    apply(on, duplicateTokens(on.getDocument(), new Set(["a", "b"]), "copy"));
    expect(names(on.getDocument())).toEqual(["card.header.title.width", "card.header.title.width copy", "card.gap", "card.gap copy", "card.header.height", "loose", "card.padding"]);
    apply(on, duplicateTokens(on.getDocument(), new Set(["b"]), "copy"));
    expect(names(on.getDocument())).toContain("card.gap copy 2");
  });

  it("deletes many in one step; a layer keeps the look it had", () => {
    const on = store();
    const refused = deleteTokens(on.getDocument(), new Set(["a", "b"]), false);
    expect(!refused.ok && refused.message).toContain("box");
    const revision = on.getRevision();
    apply(on, deleteTokens(on.getDocument(), new Set(["a", "b"]), true));
    expect(on.getRevision()).toBe(revision + 1);
    expect(names(on.getDocument())).toEqual(["card.header.height", "loose", "card.padding"]);
    expect(on.getDocument().manifest.pages[0]!.nodes[0]!.geometry.width).toBe(1);
  });
});

describe("many tokens deleted", () => {
  it("does not apply one command for each token that nothing uses", () => {
    const on = store();
    const document = on.getDocument();
    const applied = vi.spyOn(DocumentStore.prototype, "applyBatch");
    const built = deleteTokens(document, new Set(["b", "c", "d"]), true);
    expect(applied).not.toHaveBeenCalled();
    applied.mockRestore();
    apply(on, built);
    expect(names(on.getDocument())).toEqual(["card.header.title.width", "card.padding"]);
  });

  it("takes a token and the one that stands for it, whichever comes first", () => {
    for (const aliasFirst of [true, false]) {
      const on = store();
      const alias = token("x", "x", "number", null, { alias: parseId("a") });
      apply(on, { ok: true, batch: { expected_revision: 0, operations: [{ kind: "CreateToken", token: alias }, ...(aliasFirst ? [{ kind: "MoveTokens" as const, ids: [alias.id], before: parseId("a") }] : [])] } });
      apply(on, deleteTokens(on.getDocument(), new Set(["x", "a"]), true));
      expect(names(on.getDocument())).toEqual(["card.gap", "card.header.height", "loose", "card.padding"]);
      expect(on.getDocument().manifest.pages[0]!.nodes[0]!.geometry.width).toBe(1);
    }
  });
});

describe("the collection filter", () => {
  it("shows one collection, or the tokens in none", () => {
    const document = store().getDocument();
    expect(list(document, { ...NO_FILTER, collection: "in:brand" }).map((section) => [section.name, section.count])).toEqual([["Brand", 4]]);
    expect(list(document, { ...NO_FILTER, collection: "none" }).map((section) => [section.name, section.count])).toEqual([[null, 1]]);
    expect(list(document, { ...NO_FILTER, collection: "in:spare" })).toEqual([]);
    // A collection that was deleted while it was chosen no longer narrows.
    expect(list(document, { ...NO_FILTER, collection: "in:gone" })).toEqual(list(document));
  });
});
