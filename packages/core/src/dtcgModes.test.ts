// V5-F05 (0.3.2): the design-token JSON keeps the modes of collections and what a token is in each.
import { describe, expect, it } from "vitest";
import { exportTokensToDtcg, FORMAT_VERSION, importTokensFromDtcg, parseId, type Document, type Token, type TokenCollection } from "./index";

const rgb = (r: number) => ({ r, g: 0, b: 0, a: 255 });
const brand: TokenCollection = { id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }], default_mode: "south" };
const tokens: Token[] = [
  { id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: rgb(10), alias: null, collection: parseId("brand"), mode_values: { north: { value: rgb(20), modes: { dark: rgb(30) } } } },
  { id: parseId("paper"), name: "paper", kind: { kind: "color" }, value: rgb(40), alias: null },
  { id: parseId("accent"), name: "accent", kind: { kind: "color" }, value: rgb(50), alias: null, collection: parseId("brand"), mode_values: { north: { alias: "paper" } } },
  { id: parseId("gap"), name: "gap", kind: { kind: "spacing" }, value: 8, alias: null, collection: parseId("brand"), mode_values: { north: { value: 16 } } },
];
const document: Document = {
  manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1 },
  token_collections: [brand],
  tokens,
  components: [],
};
const out = () => exportTokensToDtcg(document).dtcg;

describe("modes in the design-token JSON", () => {
  it("come back as they were", () => {
    const back = importTokensFromDtcg(out());
    expect([back.errors, back.warnings]).toEqual([[], []]);
    expect(back.collections).toEqual([brand]);
    expect(back.tokens).toEqual(tokens);
  });

  it.each<[string, (file: Record<string, any>) => void, string]>([
    ["a mode its collection lacks", (file) => (file.ink.$extensions["com.layouthero"].mode_values.west = { value: rgb(1) }), "UNKNOWN_MODE"],
    ["values that are not an object", (file) => (file.ink.$extensions["com.layouthero"].mode_values = 4), "UNSUPPORTED_MODE_VALUES"],
    ["a mode list without names", (file) => (file.$extensions["com.layouthero"].collections[0].modes = [{ id: "north" }]), "UNSUPPORTED_MODES"],
  ])("say what they leave out: %s", (_, change, code) => {
    const file = JSON.parse(JSON.stringify(out())) as Record<string, any>;
    change(file);
    const back = importTokensFromDtcg(file);
    expect(back.errors).toEqual([]);
    expect(back.warnings.map((warning) => warning.code)).toContain(code);
  });
});
