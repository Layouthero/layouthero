// V5-F05: "delete and detach" keeps every value of a layer that used the token more than once.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, resolveToken, type ColorValue, type Document, type Node, type Token } from "@layouthero/core";
import { deleteTokenCommand } from "./tokenCommand.ts";

const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const number: Token = { id: parseId("n"), name: "n", kind: { kind: "number" }, value: 40, alias: null };
const ink: Token = { id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: { r: 9, g: 8, b: 7, a: 255 }, alias: null };
const stroke = { id: "s", visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, color_token: "ink" } as const;
const bind = (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, parseId("n")])) as Node["token_bindings"];
const layers = (): Node[] => [
  node("sized", { token_bindings: bind("width", "height") }),
  node("limited", { token_bindings: bind("min_width", "min_height") }),
  node("turned", { token_bindings: bind("width", "height", "rotation") }),
  node("written", { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, token_bindings: bind("font_size", "line_height", "paragraph_spacing", "paragraph_indent") }),
];
const rootOf = (nodes: Node[]) => nodes.map((item) => item.id);

const document = (): Document => ({
  manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes: layers().map((item) => ({ ...item, id: parseId(`p-${item.id.value}`) })), ordered_root_ids: rootOf(layers()).map((id) => parseId(`p-${id.value}`)) }], active_branch: null, revision: 1 },
  tokens: [number, ink],
  components: [{ id: parseId("set"), name: "Set", root_node_id: parseId("set-root"), overrides_whitelist: [], nodes: [node("set-root", { children: rootOf(layers()) }), ...layers().map((item) => ({ ...item, parent_id: parseId("set-root") }))] }],
});

describe("deleting a variable that a layer uses twice", () => {
  const result = deleteTokenCommand({ document: document(), id: "n", detach: true });
  if (!result.ok) throw new Error(result.message);
  const store = new DocumentStore({ document: document() });
  const made = store.applyBatch(result.batch);
  const after = store.getDocument();

  it("is applied", () => {
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(after.tokens).toEqual([ink]);
  });

  it.each([["a page", ""], ["a component", "component"]])("keeps every value it gave the layers of %s", (_, where) => {
    const nodes = where ? after.components[0]!.nodes : after.manifest.pages[0]!.nodes;
    const layer = (id: string) => nodes.find((item) => item.id.value === (where ? id : `p-${id}`))!;
    expect(layer("sized").geometry).toMatchObject({ width: 40, height: 40 });
    expect(layer("turned").geometry).toMatchObject({ width: 40, height: 40, rotation: 40 });
    expect(layer("limited").min).toEqual([40, 40]);
    expect(layer("written").text).toMatchObject({ font_size: 40, line_height: 40, paragraph_spacing: 40, paragraph_indent: 40 });
    expect(Object.values(layer("sized").token_bindings ?? {}).filter(Boolean)).toEqual([]);
  });
});

describe("deleting a token that a layer uses on a field and on a stroke", () => {
  const both = (): Document => {
    const doc = document();
    doc.manifest.pages[0]!.nodes = [node("inked", { token_bindings: { fill: parseId("ink") }, surface: { strokes: [{ ...stroke, dash: [] }] } })];
    doc.manifest.pages[0]!.ordered_root_ids = [parseId("inked")];
    doc.components = [];
    return doc;
  };

  it("writes both values in one change of the layer", () => {
    const result = deleteTokenCommand({ document: both(), id: "ink", detach: true });
    if (!result.ok) throw new Error(result.message);
    const store = new DocumentStore({ document: both() });
    const made = store.applyBatch(result.batch);
    expect(made.ok ? "" : made.error.message).toBe("");
    const layer = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(layer.paint).toMatchObject({ kind: "solid", r: 9, g: 8, b: 7 });
    expect(layer.surface!.strokes![0]).toMatchObject({ color: { r: 9, g: 8, b: 7, a: 255 } });
    expect(layer.surface!.strokes![0]).not.toHaveProperty("color_token");
    expect(result.batch.operations.filter((operation) => operation.kind === "UpdateNode")).toHaveLength(1);
  });
});

describe("deleting a variable that other variables take their value from", () => {
  const color = (n: number) => ({ r: n, g: n, b: n, a: 255 });
  const token = (id: string, extra: Partial<Token>): Token => ({ id: parseId(id), name: id, kind: { kind: "color" }, value: null, alias: null, ...extra });
  const empty = document();
  empty.components = [];
  empty.manifest.pages[0]!.nodes = [];
  empty.manifest.pages[0]!.ordered_root_ids = [];
  const given = (): Document => ({
    ...structuredClone(empty),
    tokens: [
      token("base", { value: color(10), modes: { light: color(20), dark: color(30) } }),
      token("plain", { value: color(40) }),
      token("whole", { alias: parseId("base") }),
      token("one-theme", { value: color(50), modes: { light: { alias: "base" }, dark: color(60) } }),
      token("both-themes", { value: color(70), modes: { light: { alias: "plain" }, dark: { alias: "base" } } }),
      token("through", { alias: parseId("whole") }),
    ],
  });

  it("keeps what they give in the light and in the dark theme", () => {
    const names = ["whole", "one-theme", "both-themes", "through"];
    const seen = (from: Document) =>
      names.map((id) => (["light", "dark"] as const).map((theme) => {
        const read = resolveToken(from.tokens, parseId(id), theme);
        return read.ok ? (read.value.typed.value as ColorValue).r : read.error.message;
      }));
    expect(seen(given())).toEqual([[20, 30], [20, 60], [40, 30], [20, 30]]);
    const result = deleteTokenCommand({ document: given(), id: "base", detach: true });
    if (!result.ok) throw new Error(result.message);
    const store = new DocumentStore({ document: given() });
    const made = store.applyBatch(result.batch);
    expect(made.ok ? "" : made.error.message).toBe("");
    expect(seen(store.getDocument())).toEqual([[20, 30], [20, 60], [40, 30], [20, 30]]);
    // A reference to another variable stays one.
    const left = (id: string) => store.getDocument().tokens.find((item) => item.id.value === id)!;
    expect(left("both-themes").modes!.light).toEqual({ alias: "plain" });
    expect(left("through").alias).toEqual(parseId("whole"));
  });

  it("writes no themes for a variable that is the same in both", () => {
    const result = deleteTokenCommand({ document: { ...given(), tokens: [token("base", { value: color(10) }), token("whole", { alias: parseId("base") })] }, id: "base", detach: true });
    expect(result.ok && result.batch.operations[0]).toEqual({ kind: "UpdateToken", id: parseId("whole"), patch: { alias: null, value: color(10) } });
  });
});
