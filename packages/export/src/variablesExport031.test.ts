// V5-F05 (0.3.1): the variables of 0.3.1 in the code exports.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type NodeSurface, type Token } from "@layouthero/core";
import { exportHtml, exportNodeCss, exportTailwind } from "./index";

const BLACK = { r: 0, g: 0, b: 0, a: 255 };
const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100_000, 100_000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const token = (id: string, kind: string, value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind } as Token["kind"], value, alias: null });
const bind = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([key, id]) => [key, parseId(id)])) as Node["token_bindings"];

function doc(nodes: Node[], tokens: Token[]): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: [parseId("root")] }], active_branch: null, revision: 1,
    },
    tokens, components: [],
  } as unknown as Document));
}

const rule = (document: Document, id: string): string[] =>
  exportNodeCss(document, { format: "html" }).get(id)!.declarations.map((line) => `${line.property}: ${line.value}`);
const html = (document: Document) => {
  const out = exportHtml(document, { format: "html" });
  return { text: out.files.map((file) => file.content).join("\n"), findings: out.diagnostics.map((item) => `${item.ruleId} ${item.nodeId?.value}`), messages: out.diagnostics.map((item) => item.message).join("\n") };
};

const TOKENS = [
  token("ink", "color", { r: 10, g: 20, b: 30, a: 255 }), token("thick", "number", 6), token("faded", "number", 40), token("tilt", "number", -4),
  token("lift", "shadow", [{ kind: "outer", offset_x: 0, offset_y: 4, blur: 12, spread: 0, color: { r: 0, g: 0, b: 0, a: 64 } }, { kind: "inner", offset_x: 1, offset_y: 1, blur: 2, spread: 0, color: BLACK }]),
  token("face", "font_family", "Inter"), token("strong", "font_weight", 700), token("caps", "text_case", "upper"),
];

const stroke = (id: string, more: object) => ({ id, visible: true, thickness: 1, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: BLACK, ...more });
const fill = (id: string, paint: object, opacity = 1) => ({ id, visible: true, opacity, blend: "normal", paint }) as NonNullable<NodeSurface["fills"]>[number];
const stops = (first: object, second: object) => [{ id: "a", offset: 0, color: BLACK, ...first }, { id: "b", offset: 1, color: BLACK, ...second }];

describe("0.3.1 variables in the export", () => {
  it("writes the colors and widths of an appearance as variables, with their factor", () => {
    const document = doc([
      node("root", null, ["box"]),
      node("box", "root", [], {
        surface: {
          fills: [
            fill("f", { kind: "solid", color: BLACK, color_token: "ink" }),
            fill("g", { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: stops({ color_token: "ink" }, {}) } }),
            fill("h", { kind: "solid", color: BLACK, color_token: "ink", color_opacity: 0.5 }, 0.5),
          ],
          strokes: [stroke("s", { color_token: "ink", width_token: "thick" })],
          shadows: [{ id: "d", visible: true, kind: "outer", offset_x: 0, offset_y: 2, blur: 4, spread: 0, color: BLACK, color_token: "ink", color_opacity: 0.25 }],
        },
      }),
    ], TOKENS);
    const css = rule(document, "box").join("\n");
    expect(css).toContain("linear-gradient(var(--lh-token-ink), var(--lh-token-ink))");
    expect(css).toContain("linear-gradient(to right, var(--lh-token-ink) 0%, rgb(0,0,0) 100%)");
    expect(css).toContain("color-mix(in srgb, var(--lh-token-ink) 25%, transparent)");
    expect(css).toContain("inset 0 0 0 calc(var(--lh-token-thick) * 1px) var(--lh-token-ink)");
    expect(css).toContain("0px 2px 4px 0px color-mix(in srgb, var(--lh-token-ink) 25%, transparent)");
    const out = html(document);
    expect(out.text).toContain("--lh-token-ink: rgb(10,20,30);");
    expect(out.text).toContain("--lh-token-thick: 6;");
    expect(out.findings).not.toContain("VARIABLE_WRITTEN_AS_VALUE box");
  });

  it("writes a gradient that fades as values, and says which variable is not kept", () => {
    const see = { r: 0, g: 0, b: 0, a: 0 };
    const document = doc([
      node("root", null, ["box"]),
      node("box", "root", [], {
        surface: { fills: [fill("g", { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: stops({ color_token: "ink" }, { color: see }) } })] },
      }),
    ], TOKENS);
    expect(rule(document, "box").join("\n")).not.toContain("var(--lh-token-ink)");
    const out = html(document);
    expect(out.findings).toContain("VARIABLE_WRITTEN_AS_VALUE box");
    expect(out.messages).toContain('"ink"');
  });

  it("keeps the factor of a fill variable of a layer", () => {
    const document = doc([node("root", null, ["box"]), node("box", "root", [], { token_bindings: bind({ fill: "ink" }), fill_color_opacity: 0.5 })], TOKENS);
    expect(rule(document, "box")).toContain("background-color: color-mix(in srgb, var(--lh-token-ink) 50%, transparent)");
    const tailwind = exportTailwind(document).files.map((file) => file.content).join("\n");
    expect(tailwind).not.toContain("bg-lh-ink");
    expect(tailwind).toContain("rgba(10,20,30,0.502)");
  });

  it("writes opacity, rotation and all shadows of a layer as variables", () => {
    const document = doc([node("root", null, ["box"]), node("box", "root", [], { token_bindings: bind({ opacity: "faded", rotation: "tilt", shadow: "lift" }) })], TOKENS);
    expect(rule(document, "box")).toEqual(expect.arrayContaining([
      "opacity: calc(var(--lh-token-faded) * 1%)",
      "transform: rotate(calc(var(--lh-token-tilt) * 1deg))",
      "box-shadow: var(--lh-token-lift)",
    ]));
    expect(html(document).text).toContain("--lh-token-lift: inset 1px 1px 2px 0px rgb(0,0,0), 0px 4px 12px 0px rgba(0,0,0,0.251);");
  });

  it("draws the shadow of a variable behind the box where the layer says so", () => {
    const own = { id: "own", visible: true, kind: "outer" as const, offset_x: 9, offset_y: 9, blur: 9, spread: 9, color: BLACK, behind: true as const };
    const document = doc([node("root", null, ["box"]), node("box", "root", [], { token_bindings: bind({ shadow: "lift" }), surface: { shadows: [own] } })], TOKENS);
    const css = rule(document, "box");
    expect(css).toContain("box-shadow: var(--lh-token-lift)");
    // The inline SVG under the fill casts the shadow of the variable, not the saved one.
    const drawn = decodeURIComponent(css.find((line) => line.startsWith("background-image:")) ?? "");
    expect(drawn).toContain("data:image/svg+xml,<svg");
    expect(drawn).toContain("<feGaussianBlur stdDeviation='6'/>");
    expect(drawn).toContain("<rect x='0' y='4' width='200' height='80' fill='rgb(0,0,0)' fill-opacity='0.251' filter='url(#b0)'/></svg>");
  });

  it("writes the variable of an opacity of 100 and a rotation of 0, which a layer says nothing about otherwise", () => {
    const tokens = [token("full", "number", 100), token("flat", "number", 0)];
    const document = doc([node("root", null, ["box"]), node("box", "root", [], { token_bindings: bind({ opacity: "full", rotation: "flat" }) })], tokens);
    expect(rule(document, "box")).toEqual(expect.arrayContaining([
      "opacity: calc(var(--lh-token-full) * 1%)",
      "transform: rotate(calc(var(--lh-token-flat) * 1deg))",
    ]));
  });

  it("writes a typeface, a weight and a letter case as variables a browser takes", () => {
    const document = doc([
      node("root", null, ["label"]),
      node("label", "root", [], { kind: "text", text: { characters: "every letter", font_size: 18, font_id: "inter-regular-4.0" }, token_bindings: bind({ font_family: "face", font_weight: "strong", text_case: "caps" }) }),
    ], TOKENS);
    const css = rule(document, "label");
    expect(css).toContain("font-weight: var(--lh-token-strong)");
    expect(css.find((line) => line.startsWith("font-family"))).toMatch(/^font-family: var\(--lh-token-face\)/);
    expect(css).toContain("text-transform: var(--lh-token-caps)");
    const out = html(document);
    expect(out.text).toContain("--lh-token-strong: 700;");
    expect(out.text).toContain('--lh-token-face: "Inter";');
    expect(out.text).toContain("--lh-token-caps: uppercase;");
    // The text is the one that was typed, and no span fixes its case.
    expect(out.text).toContain("every letter");
    expect(out.text).not.toContain("text-transform: uppercase");
  });

  it("leaves a layer without variables as it was", () => {
    const surface: NodeSurface = { fills: [fill("f", { kind: "solid", color: BLACK })], strokes: [stroke("s", {})] };
    const document = doc([node("root", null, ["box"]), node("box", "root", [], { surface })], []);
    expect(rule(document, "box").join("\n")).not.toContain("var(");
  });
});
