// V5-F05 (0.3.2): the variables of a project as files for code, with light, dark and every mode.
import { describe, expect, it } from "vitest";
import { exportTokensToDtcg, fromJson, parseId, toJson, type Document, type Token } from "@layouthero/core";
import { exportTokenFiles } from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const token = (id: string, name: string, kind: string, value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...extra }) as Token;
const brand = parseId("brand");
const density = parseId("density");

function doc(tokens: Token[], modes = true): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "*/ T", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
    },
    token_collections: modes
      ? [
          { id: brand, name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "Południe" }] },
          { id: density, name: "Density", modes: [{ id: "d1", name: "Comfortable" }, { id: "d2", name: "Compact" }] },
        ]
      : [],
    tokens,
    components: [],
  } as unknown as Document));
}

const project = () =>
  doc([
    token("ink", "Brand/Line ink", "color", rgb(0, 0, 200), {
      collection: brand,
      modes: { dark: rgb(0, 0, 90) },
      mode_values: { south: { value: rgb(200, 0, 0), modes: { dark: rgb(90, 0, 0) } } },
    } as Partial<Token>),
    token("gap", "gap", "spacing", 8, { collection: density, mode_values: { d2: { value: 4 } } } as Partial<Token>),
    // Follows the brand through its reference and has its own values by density.
    token("edge", "edge", "color", null, { alias: parseId("ink"), collection: density, mode_values: { d2: { value: rgb(1, 2, 3) } } } as Partial<Token>),
    token("plain", "plain", "number", 3),
    token("on", "shown", "boolean", true),
    token("word", "label", "text", "a \"b\" </style>; }"),
  ]);

const file = (document: Document, path: string): string => exportTokenFiles(document).files.find((item) => item.path === path)!.content;

/** The declarations of each rule, by its selector list. */
const rules = (css: string): Map<string, string> =>
  new Map([...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{\n([\s\S]*?)\n\}/g)].map((match) => [match[1]!.trim(), match[2]!]));

describe("tokens.css", () => {
  it("declares every variable under the names the pages use and a readable one", () => {
    const root = rules(file(project(), "tokens.css")).get(":root")!;
    expect(root).toContain("--lh-token-ink: rgb(0,0,200);");
    expect(root).toContain("--brand-line-ink: var(--lh-token-ink);");
    expect(root).toContain("--lh-token-gap: 8px;");
    expect(root).toContain("--lh-token-plain: 3;");
    // A value that is on or off has nothing to declare in CSS.
    expect(root).not.toContain("--lh-token-on:");
  });

  it("holds what each mode gives, light and dark", () => {
    const found = rules(file(project(), "tokens.css"));
    expect(found.get('[data-lh-brand="poludnie"]')).toContain("--lh-token-ink: rgb(200,0,0);");
    expect(found.get('[data-lh-brand="poludnie"]')).toContain("--brand-line-ink: var(--lh-token-ink);");
    // The default mode is written too: a layer may say it inside a layer that says another one.
    expect(found.get('[data-lh-brand="north"]')).toContain("--lh-token-ink: rgb(0,0,200);");
    expect(found.get(':root[data-lh-theme="dark"]')).toContain("--lh-token-ink: rgb(0,0,90);");
    expect(found.get(':root[data-lh-theme="dark"]')).not.toContain("--lh-token-gap");
    expect(found.get(':root[data-lh-theme="dark"] [data-lh-brand="poludnie"],\n:root[data-lh-theme="dark"][data-lh-brand="poludnie"]')).toContain("--lh-token-ink: rgb(90,0,0);");
  });

  it("declares a variable of two collections under one, the other and both", () => {
    const found = rules(file(project(), "tokens.css"));
    expect(found.get('[data-lh-brand="poludnie"][data-lh-density="compact"]')).toContain("--lh-token-edge: rgb(1,2,3);");
    expect(found.get('[data-lh-brand="poludnie"][data-lh-density="comfortable"]')).toContain("--lh-token-edge: rgb(200,0,0);");
    // Only the brand said on the page: the other collection keeps its default. One rule for one selector.
    expect(found.get('[data-lh-brand="poludnie"]')).toContain("--lh-token-edge: rgb(200,0,0);");
    expect(file(project(), "tokens.css").match(/^\[data-lh-brand="poludnie"\] \{$/gm)).toHaveLength(1);
  });

  it("keeps a name or a value of the project from ending a rule or a comment", () => {
    const css = file(doc([token("a", "x}; body{ /*", "text", "</style> */ } body {"), token("lh-x", "lh-token-a", "number", 1)], false), "tokens.css");
    expect([...rules(css).keys()]).toEqual([":root"]);
    expect(css).not.toContain("</style>");
    expect(css).toContain("--x-body: var(--lh-token-a);");
    // The readable names never take the name of a variable of the pages.
    expect(css).not.toContain("--lh-token-a: var(");
  });
});

describe("tokens.ts", () => {
  const part = (content: string, start: string, end: string): unknown => {
    const from = content.indexOf(start) + start.length;
    return JSON.parse(content.slice(from, content.indexOf(end, from)));
  };

  it("holds the same values typed, and only what modes and dark change", () => {
    const content = file(project(), "tokens.ts");
    const base = part(content, "export const tokens = ", " as const;") as Record<string, unknown>;
    expect(base).toMatchObject({ "brand-line-ink": "rgb(0,0,200)", gap: "8px", plain: 3, shown: true, label: 'a "b" </style>; }' });
    const variants = part(content, "export const variants: readonly TokenVariant[] = ", ";\n") as Array<{ theme: string; modes: Record<string, string>; tokens: Record<string, unknown> }>;
    const of = (theme: string, modes: Record<string, string>) => variants.find((item) => item.theme === theme && JSON.stringify(item.modes) === JSON.stringify(modes))?.tokens;
    expect(of("light", { brand: "poludnie" })!["brand-line-ink"]).toBe("rgb(200,0,0)");
    expect(of("dark", {})).toMatchObject({ "brand-line-ink": "rgb(0,0,90)" });
    expect(of("dark", { brand: "poludnie" })!["brand-line-ink"]).toBe("rgb(90,0,0)");
    expect(of("light", { brand: "poludnie", density: "compact" })!.edge).toBe("rgb(1,2,3)");
  });
});

describe("tokens.json", () => {
  it("is the design-token JSON of the project, with its modes", () => {
    expect(JSON.parse(file(project(), "tokens.json"))).toEqual(exportTokensToDtcg(project()).dtcg);
  });
});

describe("limits of the files", () => {
  it("says when the combinations of several collections are too many to write", () => {
    const modes = Array.from({ length: 9 }, (_, index) => ({ id: `m${index}`, name: `M${index}` }));
    const document = project();
    const many = {
      ...document,
      token_collections: document.token_collections!.map((collection) => ({ ...collection, modes })),
      tokens: [
        token("a", "a", "number", 1, { collection: brand, mode_values: { m1: { value: 2 } } } as Partial<Token>),
        token("b", "b", "number", null, { alias: parseId("a"), collection: density, mode_values: { m1: { value: 5 } } } as Partial<Token>),
      ],
    } as Document;
    const { files, diagnostics } = exportTokenFiles(many);
    expect(diagnostics.map((entry) => entry.ruleId)).toEqual(["TOKEN_MODE_COMBINATIONS"]);
    expect(files[0]!.content).toContain("/* Not every combination of modes is written");
  });
});
