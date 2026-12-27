// V5-F05 (0.3.2): a Tokens Studio file is read as collections, modes and light and dark; what cannot be read is
// left out and listed.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, importTokensStudio, parseId, planTokenMerge, type Document } from "./index";

const set = (value: unknown, type: string) => ({ value, type });
const file = {
  global: {
    color: { blue: { 500: set("#2255cc", "color") } },
    space: { sm: set("4", "spacing"), md: set("{space.sm} * 2", "spacing"), lg: set("1rem", "spacing") },
    font: { sans: set("Inter", "fontFamilies") },
    type: { body: set({ fontFamily: "{font.sans}", fontWeight: "Bold", fontSize: "16px", lineHeight: "150%", textDecoration: "underline" }, "typography") },
    lift: set({ x: "0", y: "-2", blur: "4", spread: "0", color: "#00000040", type: "dropShadow" }, "boxShadow"),
    broken: set("{color.nope}", "color"),
    odd: set("x", "composition"),
    tinted: { value: "{color.blue.500}", type: "color", $extensions: { "studio.tokens": { modify: { type: "lighten", value: "0.2" } } } },
  },
  light: { bg: set("#ffffff", "color") },
  dark: { bg: set("#000000", "color") },
  "brand-a": { accent: set("{color.blue.500}", "color"), gap: set("8", "sizing") },
  "brand-b": { accent: set("rgba(200, 0, 0, 0.5)", "color"), gap: set("8px", "sizing") },
  $themes: [
    { id: "1", name: "Aster", group: "Brand", selectedTokenSets: { global: "source", "brand-a": "enabled" } },
    { id: "2", name: "Birch", group: "Brand", selectedTokenSets: { global: "source", "brand-b": "enabled" } },
  ],
  $metadata: { tokenSetOrder: ["global", "light", "dark", "brand-a", "brand-b"] },
};

const read = (value: unknown = file, options = { light: "light", dark: "dark" }) => importTokensStudio(JSON.stringify(value), options);
const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });

describe("a Tokens Studio file", () => {
  const back = read();
  const token = (name: string) => back.tokens.find((item) => item.name === name);
  const collectionOf = (name: string) => back.collections.find((item) => item.id.value === token(name)?.collection?.value)?.name;

  it("turns theme groups into collections with modes, and other sets into collections", () => {
    expect(back.errors).toEqual([]);
    expect(back.collections.map((collection) => [collection.name, collection.modes?.map((mode) => mode.name)])).toEqual([
      ["global", undefined],
      ["Brand", ["Aster", "Birch"]],
    ]);
    expect(collectionOf("color.blue.500")).toBe("global");
    expect(collectionOf("accent")).toBe("Brand");
    expect(token("accent")).toMatchObject({ alias: token("color.blue.500")!.id, mode_values: { "mode-birch": { value: rgb(200, 0, 0, 128) } } });
    // The same in every theme: no value of its own for a mode.
    expect(token("gap")).toMatchObject({ kind: { kind: "number" }, value: 8 });
    expect(token("gap")!.mode_values).toBeUndefined();
  });

  it("makes light and dark the theme values, not modes", () => {
    expect(token("bg")).toMatchObject({ value: rgb(255, 255, 255), modes: { dark: rgb(0, 0, 0) } });
    expect(token("bg")!.collection).toBeUndefined();
  });

  it("reads the values as the project holds them", () => {
    expect(token("space.lg")!.value).toBe(16);
    expect(token("type.body")!.value).toEqual({ font_family: "Inter", font_size: 16, line_height: 24, font_weight: 700 });
    expect(token("lift")!.value).toEqual([{ kind: "outer", offset_x: 0, offset_y: -2, blur: 4, spread: 0, color: rgb(0, 0, 0, 64) }]);
  });

  it("leaves out math, unknown types, color changes and broken references, and lists them", () => {
    for (const name of ["space.md", "broken", "odd", "tinted"]) expect(token(name)).toBeUndefined();
    const listed = back.warnings.map((warning) => [warning.code, warning.path]);
    expect(listed).toEqual(
      expect.arrayContaining([
        ["MATH_NOT_READ", "space.md"],
        ["UNKNOWN_ALIAS", "broken"],
        ["UNSUPPORTED_DTCG_TYPE", "odd"],
        ["COLOR_CHANGE_NOT_READ", "tinted"],
        ["PART_NOT_READ", "type.body"],
        ["UNIT_MAPPED", "space.lg"],
      ]),
    );
  });

  it("applies to a project, and reading it again changes nothing", () => {
    const document: Document = {
      manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1 },
      tokens: [],
      components: [],
    };
    const plan = (base: Document) => planTokenMerge({ base_tokens: base.tokens, base_collections: base.token_collections, incoming_tokens: back.tokens, incoming_collections: back.collections });
    const store = new DocumentStore({ document });
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations: plan(document).operations });
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(plan(store.getDocument()).operations).toEqual([]);
  });

  it("without themes takes every set, the later one winning", () => {
    const plain = read({ one: { a: set("1", "number"), b: set("2", "number") }, two: { a: set("3", "number") } }, {} as never);
    expect(plain.tokens.map((item) => [item.name, item.value])).toEqual([["a", 3], ["b", 2]]);
    expect(plain.warnings.map((warning) => [warning.code, warning.path])).toEqual([["SET_OVERRIDES", "a"]]);
  });

  it("stops at its limits and writes nothing", () => {
    const code = (text: string) => {
      const found = importTokensStudio(text);
      expect(found.tokens).toEqual([]);
      return found.errors.map((error) => error.code);
    };
    expect(code("{")).toEqual(["INVALID_FORMAT"]);
    expect(code(JSON.stringify({ a: { b: set("x".repeat(5 * 1024 * 1024), "text") } }))).toEqual(["TOO_LARGE"]);
    let deep: unknown = set("1", "number");
    for (let level = 0; level < 17; level++) deep = { g: deep };
    expect(code(JSON.stringify({ s: deep }))).toEqual(["TOO_DEEP"]);
    expect(code(JSON.stringify({ s: Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`t${i}`, set("1", "number")])) }))).toEqual(["TOO_MANY"]);
    expect(code(JSON.stringify(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`s${i}`, {}]))))).toEqual(["TOO_MANY"]);
  });

  it("does not loop on references that go in a circle", () => {
    const found = read({ s: { a: set("{b}", "color"), b: set("{a}", "color") } }, {} as never);
    expect(found.tokens).toEqual([]);
    expect(found.warnings.map((warning) => warning.code)).toEqual(["UNKNOWN_ALIAS", "UNKNOWN_ALIAS"]);
  });
});
