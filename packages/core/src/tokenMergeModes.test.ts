// V5-F05 (0.3.2): an import of tokens with modes: the modes of both sides meet by id or name, what a file does not
// know stays, and the plan applies as one command batch.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  planTokenMerge,
  type Document,
  type Token,
  type TokenCollection,
} from "./index";

const rgb = (r: number) => ({ r, g: 0, b: 0, a: 255 });
const collection = (id: string, modes: string[], defaultMode?: string, name = "Brand"): TokenCollection => ({
  id: parseId(id),
  name,
  modes: modes.map((mode) => ({ id: mode, name: mode.replace(/^.*:/, "") })),
  ...(defaultMode ? { default_mode: defaultMode } : {}),
});
const color = (id: string, value: number, modes: Record<string, number> = {}, extra: Partial<Token> = {}): Token => ({
  id: parseId(id),
  name: id,
  kind: { kind: "color" },
  value: rgb(value),
  alias: null,
  collection: parseId("brand"),
  ...(Object.keys(modes).length ? { mode_values: Object.fromEntries(Object.entries(modes).map(([mode, r]) => [mode, { value: rgb(r) }])) } : {}),
  ...extra,
});

const base = (tokens: Token[], collections: TokenCollection[]): Document => ({
  manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1 },
  token_collections: collections,
  tokens,
  components: [],
});

function merged(document: Document, incoming: Token[], collections: TokenCollection[], resolutions?: Record<string, "replace" | "import_copy">) {
  const plan = planTokenMerge({
    base_tokens: document.tokens,
    base_collections: document.token_collections,
    incoming_tokens: incoming,
    incoming_collections: collections,
    ...(resolutions ? { resolutions } : {}),
  });
  if (plan.operations.length === 0) return { plan, document };
  const store = new DocumentStore({ document });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!made.ok) throw made.error;
  return { plan, document: store.getDocument() };
}

describe("a merge of tokens with modes", () => {
  const here = base([color("ink", 10, { south: 20 })], [collection("brand", ["north", "south"], "north")]);

  it("changes nothing for the same file again", () => {
    const { plan } = merged(here, here.tokens, here.token_collections!);
    expect(plan.operations).toEqual([]);
    expect(plan.entries.map((entry) => entry.kind)).toEqual(["identical_by_id"]);
  });

  it("finds the modes of another file by their names", () => {
    const file = collection("other", ["m:north", "m:south"], "m:north");
    const { plan, document } = merged(here, [color("paper", 30, { "m:south": 40 }, { collection: parseId("other") })], [file]);
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["CreateToken"]);
    expect(document.tokens[1]).toMatchObject({ collection: parseId("brand"), value: rgb(30), mode_values: { south: { value: rgb(40) } } });
  });

  it("adds the modes the project lacks", () => {
    const { document } = merged(here, [color("paper", 30, { west: 40 })], [collection("brand", ["north", "west"], "north")]);
    expect(document.token_collections![0]!.modes!.map((mode) => mode.id)).toEqual(["north", "south", "west"]);
    expect(document.tokens[1]!.mode_values).toEqual({ west: { value: rgb(40) } });
  });

  it("gives a collection without modes those of the file", () => {
    const plain = base([color("ink", 10)], [{ id: parseId("brand"), name: "Brand" }]);
    const { document } = merged(plain, [color("paper", 30, { north: 40 })], [collection("brand", ["north", "south"], "south")]);
    expect(document.token_collections![0]).toEqual(collection("brand", ["north", "south"], "south"));
    expect(document.tokens[1]!.mode_values).toEqual({ north: { value: rgb(40) } });
  });

  it("keeps each value in its mode when the two sides have another default", () => {
    // The file is written from its default, south.
    const file = collection("brand", ["north", "south"], "south");
    const { document } = merged(here, [color("paper", 40, { north: 30 })], [file]);
    expect(document.tokens[1]).toMatchObject({ value: rgb(30), mode_values: { south: { value: rgb(40) } } });
  });

  it("shows a changed value of a mode, and keeps the modes the file does not know", () => {
    const three = base([color("ink", 10, { south: 20, west: 25 })], [collection("brand", ["north", "south", "west"], "north")]);
    const file = [color("ink", 10, { south: 99 })];
    const held = merged(three, file, [collection("brand", ["north", "south"], "north")]);
    expect(held.plan.has_blocking_conflicts).toBe(true);
    expect(held.plan.conflicts[0]!.differences).toEqual(["mode_values"]);
    const replaced = merged(three, file, [collection("brand", ["north", "south"], "north")], { ink: "replace" });
    expect(replaced.document.tokens[0]!.mode_values).toEqual({ south: { value: rgb(99) }, west: { value: rgb(25) } });
    // A file without the mode and without a change of the others says nothing new.
    expect(merged(three, [color("ink", 10, { south: 20 })], [collection("brand", ["north", "south"], "north")]).plan.operations).toEqual([]);
  });

  it("points the references of a mode at the copy", () => {
    const document = base([color("tone", 1)], [collection("brand", ["north", "south"], "north")]);
    const incoming = [color("tone", 2), color("ink", 10, {}, { mode_values: { south: { alias: "tone" } } })];
    const { document: after } = merged(document, incoming, document.token_collections!, { tone: "import_copy" });
    const copy = after.tokens.find((token) => token.name.startsWith("tone-"))!;
    expect(after.tokens.find((token) => token.id.value === "ink")!.mode_values).toEqual({ south: { alias: copy.id.value } });
  });
});

describe("a file that names no collection", () => {
  const here = base([color("ink", 10, { south: 20 })], [collection("brand", ["north", "south"], "north")]);
  const plain = (value: number) => [{ id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: rgb(value), alias: null } as Token];

  it("says nothing new with the same value", () => {
    expect(merged(here, plain(10), []).plan.entries.map((entry) => entry.kind)).toEqual(["identical_by_id"]);
  });

  it("replaces the value and keeps the collection and the modes it does not know", () => {
    const { plan, document } = merged(here, plain(99), [], { ink: "replace" });
    expect(plan.conflicts[0]!.differences).toEqual(["value"]);
    expect(document.tokens[0]).toMatchObject({ value: rgb(99), collection: parseId("brand"), mode_values: { south: { value: rgb(20) } } });
  });
});
