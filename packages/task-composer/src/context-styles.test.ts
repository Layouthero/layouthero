// A model has to know that a saved style, a mode or a variable decides what a layer shows, or it changes a value
// that nobody sees.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Token } from "@layouthero/core";
import { buildContextPreview } from "./context-preview";

const node = (id: string, extra: Record<string, unknown> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: null, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
}) as unknown as Node;

const text = (id: string, value: string): Token => ({ id: parseId(id), name: id, kind: { kind: "text" }, value, alias: null }) as unknown as Token;

function given(nodes: Node[], tokens: Token[]): Document {
  return {
    manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens,
    components: [],
  };
}

describe("what a model is told about saved styles and variables", () => {
  it("names the style, the effect style, the modes and the variant variables of a layer", async () => {
    const set = { style: "card", effect_style: "raised", modes: { brand: "compact" }, variant_tokens: { tone: "tone" } };
    const preview = await buildContextPreview({ document: given([node("dressed", set)], []), selection: { frameIds: ["dressed"] } });

    const values = Object.fromEntries(preview.fields.map((field) => [field.field, field.value]));
    expect(values).toMatchObject(set);
  });

  it("counts a variable that picks a variant as used, and keeps the one of a withheld layer out", async () => {
    const nodes = [node("shown", { variant_tokens: { tone: "used" } }), node("secret", { variant_tokens: { tone: "hidden" } })];
    const tokens = [text("free", "a"), text("hidden", "b"), text("used", "c")];

    const preview = await buildContextPreview({
      document: given(nodes, tokens),
      selection: { frameIds: ["shown", "secret"], relevantTokens: true },
      excludedLayerIds: ["secret"],
    });

    expect(preview.tokens.map((item) => (item.token as { id: string }).id)).toEqual(["used", "free"]);
  });
});

it.each(["private", "hidden"] as const)("keeps the name and value of a variable written only to a %s instance part out of the request", async (visibility) => {
  const instance = node("instance", {
    kind: "instance", component_ref: parseId("component"),
    overrides: { "part.token_bindings.characters": { token_id: "Salary variable" }, "part.visible": false },
  });
  const doc = given([instance], [text("Salary variable", "Confidential figure"), text("Public variable", "Public figure")]);
  doc.components.push({
    id: parseId("component"), name: "Component", root_node_id: parseId("root"),
    overrides_whitelist: ["part.visible", "part.token_bindings.characters"],
    nodes: [
      node("root", { children: [parseId("part")] }),
      node("part", {
        kind: "text", parent_id: parseId("root"),
        text: { characters: "Title", font_id: "inter-regular-4.0", font_size: 12 },
        semantic_role: visibility === "private" ? "private" : null,
      }),
    ],
  });
  const preview = await buildContextPreview({
    document: doc,
    selection: { frameIds: ["instance"], relevantTokens: true },
    excludedLayerIds: visibility === "private" ? ["part"] : [],
  });
  expect(preview.tokens.map((item) => (item.token as { id: string }).id)).toEqual(["Public variable"]);
  expect(JSON.stringify(preview.tokens)).not.toContain("Confidential figure");
});

describe("a variable that only withheld layers use, by a way round", () => {
  const color = (id: string, extra: Record<string, unknown> = {}): Token =>
    ({ id: parseId(id), name: id, kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: null, ...extra }) as unknown as Token;
  const fill = (id: string, token: string) => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 0, b: 0, a: 255 }, color_token: token } });
  const kit = (nodes: Node[], more: Partial<Document> = {}): Partial<Document> => ({
    components: [{ id: parseId("kit"), name: "Kit", root_node_id: parseId("kit-root"), overrides_whitelist: ["kit-root.surface.fills"], nodes }], ...more,
  });
  const placed = { kind: "instance", component_ref: parseId("kit") };
  /** What a layer has, the project around it, and the variables beside `secret` and `free`. */
  const ways: Record<string, [layer: Record<string, unknown>, project: Partial<Document>, tokens: Token[]]> = {
    "a mode of another variable": [{ token_bindings: { fill: parseId("first") } }, {}, [color("first", { mode_values: { night: { alias: "secret" } } })]],
    "the dark value in a mode": [{ token_bindings: { fill: parseId("first") } }, {}, [color("first", { mode_values: { night: { modes: { dark: { alias: "secret" } } } } })]],
    "a saved style": [{ style: "look" }, { styles: [{ id: parseId("look"), name: "Look", kind: "appearance", fills: [fill("f", "secret")] }] as unknown as Document["styles"] }, []],
    "a saved style and a mode": [{ style: "look" }, { styles: [{ id: parseId("look"), name: "Look", kind: "appearance", fills: [fill("f", "first")] }] as unknown as Document["styles"] }, [color("first", { mode_values: { night: { alias: "secret" } } })]],
    "the look an instance gives its component": [{ ...placed, overrides: { "kit-root.surface.fills": [fill("f", "secret")] } }, kit([node("kit-root")]), []],
    "a component nothing else shows": [placed, kit([node("kit-root", { token_bindings: { fill: parseId("secret") } })]), []],
  };

  const told = async (nodes: Node[], project: Partial<Document>, tokens: Token[], excluded: string[]) => {
    const document = { ...given(nodes, [color("free"), ...tokens, color("secret")]), ...project };
    const preview = await buildContextPreview({ document, selection: { frameIds: ["shown"], relevantTokens: true }, excludedLayerIds: excluded });
    return preview.tokens.map((item) => (item.token as { id: string }).id);
  };

  it.each(Object.keys(ways))("is not told: %s", async (way) => {
    const [layer, project, tokens] = ways[way]!;
    expect(await told([node("shown"), node("hidden", layer)], project, tokens, ["hidden"])).toEqual(["free"]);
    const inside = [node("shown"), node("closed", { children: [parseId("inner")] }), node("inner", { ...layer, parent_id: parseId("closed") })];
    expect(await told(inside, project, tokens, ["closed"])).toEqual(["free"]);
  });

  it.each(Object.keys(ways))("is told when a layer in sight uses it the same way: %s", async (way) => {
    const [layer, project, tokens] = ways[way]!;
    expect(await told([node("shown", layer), node("hidden", layer)], project, tokens, ["hidden"])).toContain("secret");
  });

  it("stands first when a layer of the request uses it through a style or a mode", async () => {
    for (const way of ["a mode of another variable", "a saved style", "a saved style and a mode", "the look an instance gives its component"]) {
      const [layer, project, tokens] = ways[way]!;
      const ids = await told([node("shown", layer)], project, tokens, []);
      expect(ids.at(-1), way).toBe("free");
    }
  });
});
