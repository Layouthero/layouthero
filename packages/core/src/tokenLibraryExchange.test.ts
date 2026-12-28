import { describe, expect, it } from "vitest";
import {
  exportTokenExchangePackage,
  exportTokensToDtcg,
  importTokenExchangePackage,
  importTokensFromDtcg,
} from "./dtcg";
import { FORMAT_VERSION, parseId, type Document, type Token } from "./index";
import { planTokenMerge } from "./tokenMerge";

const emptyDocument = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-lib"), project_id: parseId("proj-lib"), title: "lib",
    created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
    pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

const token = (id: string, name: string, rest: Partial<Token> = {}): Token => ({
  id: parseId(id),
  name,
  kind: { kind: "number" },
  value: 8,
  alias: null,
  ...rest,
});

const library = (): Document => ({
  ...emptyDocument(),
  token_collections: [
    { id: parseId("sizes"), name: "Sizes", description: "Every width and gap" },
    { id: parseId("later"), name: "Later" },
  ],
  tokens: [
    token("b", "space.big", { value: 32, collection: parseId("sizes"), scopes: ["spacing"] }),
    token("a", "space.small", { description: "The least room", collection: parseId("sizes") }),
    token("c", "radius.card", { kind: { kind: "radius" }, value: 4 }),
  ],
});

describe("collections, descriptions and scopes in token exchange", () => {
  it("come back as they were, the order and an empty collection included", () => {
    const document = library();
    const exported = exportTokensToDtcg(document);
    expect(exported.warnings).toEqual([]);
    const space = (exported.dtcg.space as Record<string, Record<string, unknown>>).small!;
    expect(space.$description).toBe("The least room");

    const imported = importTokensFromDtcg(JSON.parse(JSON.stringify(exported.dtcg)));
    expect(imported.errors).toEqual([]);
    expect(imported.warnings).toEqual([]);
    expect(imported.collections).toEqual(document.token_collections);
    expect(imported.tokens).toEqual(document.tokens);
  });

  it("come back through a package", () => {
    const document = library();
    const imported = importTokenExchangePackage(JSON.parse(JSON.stringify(exportTokenExchangePackage(document).package)));
    expect(imported.collections).toEqual(document.token_collections);
    expect(imported.tokens).toEqual(document.tokens);
  });

  it("reads the description of any file, and drops with a word what does not fit", () => {
    const imported = importTokensFromDtcg({
      brand: { $type: "color", $value: "#102030", $description: "Ours" },
      odd: {
        $type: "number",
        $value: 2,
        $extensions: { "com.layouthero": { collection: "nowhere", scopes: ["opacity", "fill"] } },
      },
    });
    expect(imported.errors).toEqual([]);
    expect(imported.tokens[0]).toMatchObject({ name: "brand", description: "Ours" });
    expect(imported.tokens[1]).toMatchObject({ scopes: ["opacity"] });
    expect(imported.tokens[1]).not.toHaveProperty("collection");
    expect(imported.warnings.map((warning) => warning.code)).toEqual(["UNKNOWN_COLLECTION", "UNSUPPORTED_SCOPE"]);
  });

  it("says what a file without its own part loses", () => {
    const exported = exportTokensToDtcg(library(), { include_extensions: false });
    expect(exported.warnings.map((warning) => warning.code)).toContain("COLLECTIONS_AND_SCOPES_OMITTED");
    expect(exported.dtcg.$extensions).toBeUndefined();
  });
});

describe("the kinds of 0.3.1 in token exchange", () => {
  it("come back as they were", () => {
    const shadow = { kind: "outer", offset_x: -2, offset_y: 4, blur: 12, spread: 0, color: { r: 0, g: 0, b: 0, a: 64 } };
    const document = {
      ...emptyDocument(),
      tokens: [
        token("lift", "lift", { kind: { kind: "shadow" }, value: [shadow, { ...shadow, kind: "inner" }] }),
        token("flat", "flat", { kind: { kind: "shadow" }, value: [] }),
        token("face", "face", { kind: { kind: "font_family" }, value: "Inter" }),
        token("strong", "strong", { kind: { kind: "font_weight" }, value: 700 }),
        token("caps", "caps", { kind: { kind: "text_case" }, value: "upper" }),
      ],
    };
    const exported = exportTokensToDtcg(document);
    expect(exported.warnings.map((warning) => warning.code)).toEqual(["NONSTANDARD_DTCG_TYPE"]);
    const imported = importTokensFromDtcg(JSON.parse(JSON.stringify(exported.dtcg)));
    expect(imported.errors).toEqual([]);
    expect(imported.warnings).toEqual([]);
    expect(imported.tokens.map(({ id, kind, value }) => ({ id, kind, value }))).toEqual(
      document.tokens.map(({ id, kind, value }) => ({ id, kind, value })),
    );
  });

  it("reads the shadow and the family of another file", () => {
    const imported = importTokensFromDtcg({
      lift: { $type: "shadow", $value: { color: "#00000040", offsetX: "-1px", offsetY: "0.25rem", blur: "12px" } },
      face: { $type: "fontFamily", $value: ["Inter", "sans-serif"] },
    });
    expect(imported.errors).toEqual([]);
    expect(imported.tokens[0]!.value).toEqual([{ kind: "outer", offset_x: -1, offset_y: 4, blur: 12, spread: 0, color: { r: 0, g: 0, b: 0, a: 64 } }]);
    expect(imported.tokens[1]).toMatchObject({ kind: { kind: "font_family" }, value: "Inter" });
  });
});

describe("merging a library", () => {
  it("makes the collections that are missing and joins one of the same name", () => {
    const source = library();
    const base = {
      ...emptyDocument(),
      token_collections: [{ id: parseId("mine"), name: "Sizes" }],
    };
    const plan = planTokenMerge({
      base_tokens: base.tokens,
      base_collections: base.token_collections,
      incoming_tokens: source.tokens,
      incoming_collections: source.token_collections,
    });
    expect(plan.operations.map((operation) => operation.kind)).toEqual([
      "CreateTokenCollection",
      "CreateToken",
      "CreateToken",
      "CreateToken",
    ]);
    expect(plan.operations[0]).toMatchObject({ collection: { name: "Later" } });
    expect(plan.operations[1]).toMatchObject({ token: { collection: parseId("mine") } });
  });

  it("keeps the collection and the places of a token when a file that names neither replaces its value", () => {
    const source = library();
    const here = source.tokens[0]!;
    const plain = (value: unknown): Token => ({ id: here.id, name: here.name, kind: here.kind, value, alias: here.alias, ...(here.modes ? { modes: here.modes } : {}), ...(here.description ? { description: here.description } : {}) });
    const same = planTokenMerge({ base_tokens: [here], base_collections: source.token_collections, incoming_tokens: [plain(here.value)] });
    expect(same.entries.map((entry) => entry.kind)).toEqual(["identical_by_id"]);
    const replaced = planTokenMerge({ base_tokens: [here], base_collections: source.token_collections, incoming_tokens: [plain(99)], resolutions: { [here.id.value]: "replace" } });
    expect(replaced.conflicts[0]!.differences).toEqual(["value"]);
    expect(replaced.operations).toMatchObject([{ kind: "UpdateToken", patch: { value: 99, collection: here.collection, scopes: here.scopes } }]);
  });

  it("sees a new description as a difference and takes it over", () => {
    const source = library();
    const changed = source.tokens.map((item) => ({ ...item, description: "New words" }));
    const plan = planTokenMerge({ base_tokens: source.tokens, incoming_tokens: changed });
    expect(plan.conflicts[0]!.differences).toEqual(["description"]);
    const replaced = planTokenMerge({
      base_tokens: source.tokens,
      incoming_tokens: changed,
      resolutions: { b: "replace" },
    });
    expect(replaced.operations[0]).toMatchObject({ kind: "UpdateToken", patch: { description: "New words" } });
  });
});

describe("the typeface of a text style in token exchange", () => {
  const styled = (family: string): Document => ({
    ...emptyDocument(),
    tokens: [
      token("s", "text.quote", {
        kind: { kind: "typography" },
        value: { font_family: family, font_size: 16, line_height: 24, font_weight: 400 },
      }),
    ],
  });
  const written = (document: Document) => {
    const { dtcg } = exportTokensToDtcg(document);
    const quote = (dtcg.text as Record<string, Record<string, unknown>>).quote!;
    return { dtcg, family: (quote.$value as Record<string, unknown>).fontFamily };
  };
  const family = (tokens: Token[]) => (tokens[0]!.value as { font_family: string }).font_family;

  it("is written by its name, and a face id comes back as it was", () => {
    for (const [id, name] of [["amiri-regular-1.001", "Amiri"], ["noto-sans-hebrew-3.001", "Noto Sans Hebrew"]] as const) {
      const out = written(styled(id));
      expect(out.family).toBe(name);
      const back = importTokensFromDtcg(out.dtcg).tokens;
      expect(family(back)).toBe(id);
      const plan = planTokenMerge({ base_tokens: styled(id).tokens, incoming_tokens: back });
      expect(plan.entries.map((entry) => entry.kind)).toEqual(["identical_by_id"]);
    }
  });

  it("repairs an old style that held the bare name, as one change", () => {
    const document = styled("Amiri");
    const out = written(document);
    expect(out.family).toBe("Amiri");
    const imported = importTokensFromDtcg(out.dtcg);
    expect(family(imported.tokens)).toBe("amiri-regular-1.001");
    const plan = planTokenMerge({ base_tokens: document.tokens, incoming_tokens: imported.tokens });
    // The import shows the style as changed; the person decides.
    expect(plan.conflicts.map((conflict) => conflict.differences)).toEqual([["value"]]);
  });
});
