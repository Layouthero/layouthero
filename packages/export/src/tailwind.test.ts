// X.07: Tailwind export with token aliases; an unusual value has an explicit mapping or a warning.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type Token } from "@layouthero/core";
import { exportHtml, exportTailwind } from "./index";
import { withoutOverlaps } from "./tailwind";

const pad = (n: number) => ({ top: n, right: n, bottom: n, left: n });
const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 10, y: 20, width: 100, height: 50, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const token = (id: string, name: string, kind: string, value: unknown, more: object = {}) => ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...more }) as unknown as Token;

function doc(nodes: Node[], tokens: Token[] = [], theme: "light" | "dark" = "light"): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T & <T>", created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: [nodes[0]!.id] }], active_branch: null, revision: 3, artwork_theme: theme,
    },
    tokens, components: [],
  } as unknown as Document));
}
const file = (document: Document, name: string) => exportTailwind(document).files.find((f) => f.path === name)!.content;
const classesOf = (document: Document, id: string) => new RegExp(`class="([^"]*\\blh-${id})( [^"]*)?"`).exec(file(document, "index.html"))![2]!.trim().split(" ");
const line = (property: string, value: string) => ({ property, value, source: "layer" as const });

describe("Tailwind export", () => {
  const TOKENS = [
    token("c1", "Brand / 500", "color", { r: 0, g: 160, b: 0, a: 255 }),
    token("c2", "Call to action", "color", { r: 0, g: 0, b: 0, a: 255 }, { alias: parseId("c1") }),
    token("s1", "Gutter", "spacing", 14),
  ];

  it("keeps a token alias as an alias and uses it as a class", () => {
    const document = doc([
      node("root", null, ["a"], { layout: { kind: "row", gap: 3, padding: pad(0), align: "start" }, token_bindings: { fill: parseId("c2"), gap: parseId("s1") } }),
      node("a", "root", []),
    ], TOKENS);
    const css = file(document, "tailwind.css");
    expect(css).toContain("--color-lh-brand-500: rgb(0,160,0);");
    expect(css).toContain("--color-lh-call-to-action: var(--color-lh-brand-500);");
    expect(css).toContain("--spacing-lh-gutter: 14px;");
    const classes = classesOf(document, "root");
    expect(classes).toEqual(expect.arrayContaining(["flex", "flex-row", "bg-lh-call-to-action", "gap-lh-gutter"]));
    // The bound value replaces the layer's own; both together would depend on Tailwind's order.
    expect(classes.filter((name) => /^(bg|gap)-/.test(name))).toEqual(["gap-lh-gutter", "bg-lh-call-to-action"].sort((a, b) => classes.indexOf(a) - classes.indexOf(b)));
  });

  it("two tokens with one name get two theme names", () => {
    const css = file(doc([node("root", null, [])], [TOKENS[0]!, token("c9", "brand-500", "color", { r: 9, g: 9, b: 9, a: 255 })]), "tailwind.css");
    expect(css).toContain("--color-lh-brand-500: rgb(0,160,0);");
    expect(css).toContain("--color-lh-brand-500-2: rgb(9,9,9);");
  });

  it("names an unusual value: arbitrary property, rule in the style sheet, or a warning for a token", () => {
    const document = doc([
      node("root", null, ["a"]),
      node("a", "root", [], {
        geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 30 },
        surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "a_b[1]", status: "ok" } }] } as Node["surface"],
      }),
    ], [token("t1", "Body", "typography", { font_family: "Inter", font_size: 16, line_height: 1.2, font_weight: 400 })]);
    const result = exportTailwind(document);
    expect(classesOf(document, "a")).toContain("[transform:rotate(30deg)]");
    expect(file(document, "tailwind.css")).toContain('.lh-a {\n  background-image: url("assets/a_b%5B1%5D");\n}');
    const codes = result.diagnostics.filter((d) => d.ruleId.startsWith("TAILWIND_")).map((d) => [d.ruleId, d.severity]);
    expect(codes).toContainEqual(["TAILWIND_VALUE_IN_CSS", "info"]);
    expect(codes).toContainEqual(["TAILWIND_TOKEN_NOT_MAPPED", "warning"]);
    expect(result.diagnostics.find((d) => d.message.includes("[transform:rotate(30deg)]"))?.ruleId).toBe("TAILWIND_ARBITRARY_PROPERTY");
    // Every finding of the HTML export is here too.
    expect(result.diagnostics.map((d) => d.ruleId)).toEqual(expect.arrayContaining(exportHtml(document, { format: "html" }).diagnostics.map((d) => d.ruleId)));
  });

  it("escapes the document's own text", () => {
    expect(file(doc([node("root", null, [])]), "index.html")).toContain("<title>T &amp; &lt;T&gt;</title>");
  });

  it("leaves no two declarations of a layer that set the same thing", () => {
    expect(withoutOverlaps([line("margin", "0"), line("margin-left", "auto")]).map((l) => `${l.property}:${l.value}`)).toEqual([
      "margin-top:0", "margin-right:0", "margin-bottom:0", "margin-left:auto",
    ]);
    expect(withoutOverlaps([line("column-gap", "1px"), line("row-gap", "2px"), line("gap", "3px")])).toEqual([line("gap", "3px")]);
    expect(withoutOverlaps([line("padding", "0"), line("padding", "1px 2px 3px 4px")])).toEqual([line("padding", "1px 2px 3px 4px")]);
  });
});
