// V5-F05: variables in the code exports: CSS variables where CSS can hold them, values and a finding where not.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type Token } from "@layouthero/core";
import { exportHtml, exportNodeCss, exportTailwind } from "./index";

const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100_000, 100_000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

const token = (id: string, kind: string, value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind } as Token["kind"], value, alias: null, ...extra });

const bind = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([key, id]) => [key, parseId(id)])) as Node["token_bindings"];

function doc(nodes: Node[], tokens: Token[], components: unknown[] = []): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens, components,
  } as unknown as Document));
}

const text = (characters: string) => ({ characters, font_size: 16, font_id: "inter-regular-4.0" });

/** The declarations of one layer, as `property: value`. */
const rule = (document: Document, id: string): string[] =>
  exportNodeCss(document, { format: "html" }).get(id)!.declarations.map((line) => `${line.property}: ${line.value}`);

const html = (document: Document) => {
  const out = exportHtml(document, { format: "html" });
  return { text: out.files.map((file) => file.content).join("\n"), findings: out.diagnostics.map((item) => `${item.ruleId} ${item.nodeId?.value}`) };
};

describe("variables in the export", () => {
  const tokens = [
    token("w", "number", 240), token("low", "number", -4), token("gapn", "number", 12), token("pad", "spacing", 8), token("side", "number", 20),
    token("round", "number", 6), token("size", "number", 24), token("weight", "number", 700), token("family", "text", "Amiri"),
    token("words", "text", 'Say "hi" </style>'), token("off", "boolean", false),
  ];

  it("keeps the gap between the rows of a wrap and a grid when a spacing token gives the gap", () => {
    const pad = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const layout of [
      { kind: "wrap", gap: 12, row_gap: 4, padding: pad, align: "start" },
      { kind: "grid", columns: 2, gap: 12, row_gap: 0, padding: pad, align: "start" },
    ] as Node["layout"][]) {
      const document = doc([node("root", null, ["box"], { layout, token_bindings: bind({ gap: "pad" }) }), node("box", "root", [])], tokens);
      const gaps = rule(document, "root").filter((line) => /gap:/.test(line));
      expect(gaps).toEqual(["column-gap: var(--lh-token-pad)", `row-gap: ${(layout as { row_gap: number }).row_gap}px`]);
      const classes = exportTailwind(document).files.map((file) => file.content).join("\n");
      expect(classes).toMatch(/gap-x-/);
      expect(classes).not.toMatch(/[" ]gap-(?!x-|y-)/);
    }
    const row = doc([node("root", null, ["box"], { layout: { kind: "row", gap: 12, padding: pad, align: "start" }, token_bindings: bind({ gap: "pad" }) }), node("box", "root", [])], tokens);
    expect(rule(row, "root").at(-1)).toBe("gap: var(--lh-token-pad)");
  });

  it("writes sizes, spacing, corners and text values as CSS variables", () => {
    const document = doc([
      node("root", null, ["box", "label"], {
        layout: { kind: "wrap", gap: 4, row_gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" },
        token_bindings: bind({ gap: "gapn", row_gap: "pad", padding: "pad", padding_left: "side" }),
      }),
      node("box", "root", [], { token_bindings: bind({ width: "w", min_height: "w", radius: "round" }) }),
      node("label", "root", [], { kind: "text", text: text("Typed"), token_bindings: bind({ font_size: "size", line_height: "w", letter_spacing: "low", font_weight: "weight", font_family: "family" }) }),
    ], tokens);
    expect(rule(document, "root")).toEqual(expect.arrayContaining([
      "column-gap: calc(var(--lh-token-gapn) * 1px)",
      "row-gap: var(--lh-token-pad)",
      "padding: var(--lh-token-pad) var(--lh-token-pad) var(--lh-token-pad) calc(var(--lh-token-side) * 1px)",
    ]));
    expect(rule(document, "root").filter((line) => /^(gap|padding):/.test(line))).toHaveLength(1);
    expect(rule(document, "box")).toEqual(expect.arrayContaining([
      "width: calc(var(--lh-token-w) * 1px)", "min-height: calc(var(--lh-token-w) * 1px)", "border-radius: calc(var(--lh-token-round) * 1px)",
    ]));
    expect(rule(document, "label")).toEqual(expect.arrayContaining([
      "font-size: calc(var(--lh-token-size) * 1px)", "line-height: calc(var(--lh-token-w) * 1px)", "letter-spacing: calc(var(--lh-token-low) * 1px)",
    ]));
    expect(rule(document, "label").find((line) => line.startsWith("font-family"))).toMatch(/^font-family: var\(--lh-token-family\), "Inter"/);
    const out = html(document);
    for (const declared of ["--lh-token-w: 240;", "--lh-token-pad: 8px;", '--lh-token-family: "Amiri";', '--lh-token-words: "Say \\"hi\\" \\3c /style\\3e ";']) expect(out.text).toContain(declared);
    expect(out.text).not.toContain("--lh-token-off");
    // Amiri has one weight, so the drawn one is not the one of the variable.
    expect(out.findings).toContain("VARIABLE_WRITTEN_AS_VALUE label");
  });

  it("writes a content and a visibility as they are now, and says so", () => {
    const document = doc([
      node("root", null, ["label", "gone"]),
      node("label", "root", [], { kind: "text", text: text("Typed"), token_bindings: bind({ characters: "words" }) }),
      node("gone", "root", [], { token_bindings: bind({ visible: "off", width: "low" }) }),
    ], tokens);
    const out = html(document);
    expect(out.text).toContain("Say &quot;hi&quot; &lt;/style&gt;");
    expect(out.text).not.toContain("Typed");
    expect(rule(document, "gone")).toEqual(expect.arrayContaining(["display: none", "width: 0px"]));
    expect(out.findings).toEqual(expect.arrayContaining(["VARIABLE_CONTENT_STATIC label", "VARIABLE_VISIBILITY_STATIC gone", "VARIABLE_WRITTEN_AS_VALUE gone"]));
  });

  it("keeps what was written for a spacing token before", () => {
    const document = doc([node("root", null, [], { layout: { kind: "row", gap: 4, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: bind({ gap: "pad", padding: "pad" }) })], tokens);
    expect(rule(document, "root").filter((line) => /^(gap|padding)/.test(line))).toEqual(
      ["padding: 8px 8px 8px 8px", "gap: 8px", "gap: var(--lh-token-pad)", "padding: var(--lh-token-pad)"]);
  });

  it("takes the size and visibility of an instance from the instance layer", () => {
    const component = {
      id: parseId("k"), name: "K", root_node_id: parseId("k0"),
      nodes: [node("k0", null, [], { token_bindings: bind({ width: "round", visible: "off" }) })], overrides_whitelist: [],
    };
    const shown = {
      id: parseId("s"), name: "S", root_node_id: parseId("s0"),
      nodes: [node("s0", null, [], { token_bindings: bind({ width: "round" }) })], overrides_whitelist: [],
    };
    const instance = (id: string, over: Partial<Node>) => node(id, "root", [], { kind: "instance", component_ref: parseId("k"), paint: { kind: "none" }, ...over });
    const document = doc([node("root", null, ["own", "bound", "seen", "gone"]), instance("own", {}), instance("bound", { token_bindings: bind({ width: "w" }) }),
      instance("seen", { component_ref: parseId("s") }), instance("gone", { component_ref: parseId("s"), visible: false })], tokens, [component, shown]);
    const out = html(document).text;
    const block = (id: string) => new RegExp(`\\.lh-${id} \\{[^}]*\\}`).exec(out)![0];
    expect(block("own")).toContain("width: 200px");
    // The main layer of "own" is hidden by a variable, so the copy is hidden too.
    expect(block("own")).toContain("display: none");
    expect(block("seen")).toContain("width: 200px");
    expect(block("seen")).not.toContain("display: none");
    expect(block("gone")).toContain("display: none");
    expect(block("bound")).toContain("width: calc(var(--lh-token-w) * 1px)");
  });

  it("gives Tailwind the values it has no name for", () => {
    const document = doc([node("root", null, ["box"]), node("box", "root", [], { token_bindings: bind({ width: "w" }) })], tokens);
    const out = exportTailwind(document).files.map((file) => file.content).join("\n");
    expect(out).toContain("w-[240px]");
    expect(out).not.toContain("var(--lh-token-w)");
  });
});
