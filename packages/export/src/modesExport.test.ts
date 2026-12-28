// V5-F05 (0.3.2): the page export switches modes as the editor does, however the frames that name them are nested.
import { describe, expect, it } from "vitest";
import { fromJson, modesAt, parseId, resolveToken, toJson, type Document, type Node, type Token } from "@layouthero/core";
import { exportHtml, exportReactProject, exportTailwind } from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [100_000, 100_000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const color = (id: string, value: unknown, extra: Partial<Token> = {}): Token => ({ id: parseId(id), name: id, kind: { kind: "color" }, value, alias: null, ...extra });
const fill = (id: string) => ({ token_bindings: { fill: parseId(id) } });
const brand = parseId("brand");
const density = parseId("density");

/**
 * `ink` changes with the brand. `accent` refers to `tight` in one brand and to `loose` in the other, and both of
 * those change with the density.
 */
function doc(nodes: Node[], roots: string[], extra: { pageModes?: Record<string, string>; components?: unknown[] } = {}): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: roots.map(parseId), ...(extra.pageModes ? { modes: extra.pageModes } : {}) }],
      active_branch: null, revision: 1,
    },
    token_collections: [
      { id: brand, name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "Południe \"2\"" }] },
      { id: density, name: "Density", modes: [{ id: "d1", name: "Comfortable" }, { id: "d2", name: "Compact" }] },
    ],
    tokens: [
      color("ink", rgb(0, 0, 200), { collection: brand, mode_values: { south: { value: rgb(200, 0, 0) } } }),
      color("tight", rgb(0, 150, 0), { collection: density, mode_values: { d2: { value: rgb(200, 200, 0) } } }),
      color("loose", rgb(10, 10, 10), { collection: density, mode_values: { d2: { value: rgb(250, 250, 250) } } }),
      color("accent", rgb(1, 1, 1), { collection: brand, alias: parseId("tight"), mode_values: { south: { alias: "loose" } } }),
    ],
    components: extra.components ?? [],
  } as unknown as Document));
}

interface Element {
  tag: string;
  attributes: Record<string, string>;
  parent: Element | null;
}

const VOID = new Set(["meta", "link", "br", "img", "input", "hr"]);
function elements(html: string): Element[] {
  const out: Element[] = [];
  let at = null as Element | null;
  for (const [, closing, tag, rest, selfClosing] of html.replace(/<style>[\s\S]*?<\/style>/g, "").matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    if (closing) {
      at = at?.parent ?? null;
      continue;
    }
    const attributes = Object.fromEntries([...rest!.matchAll(/([\w-]+)="([^"]*)"/g)].map((match) => [match[1]!, match[2]!]));
    const element: Element = { tag: tag!, attributes, parent: at };
    out.push(element);
    if (!selfClosing && !VOID.has(tag!.toLowerCase())) at = element;
  }
  return out;
}

/** The value of a custom property at an element, by the rules of `:root` and of the mode attributes. */
function propertyAt(css: string, element: Element | null, name: string): string | undefined {
  if (!element) {
    const root = /:root \{([^}]*)\}/.exec(css)?.[1] ?? "";
    return new RegExp(`${name}: ([^;]+);`).exec(root)?.[1];
  }
  let found: string | undefined;
  for (const [, selector, body] of css.matchAll(/^((?:\[data-lh-[\w-]+="[\w-]+"\])+) \{([^}]*)\}/gm)) {
    const matches = [...selector!.matchAll(/\[([\w-]+)="([\w-]+)"\]/g)].every(([, key, value]) => element.attributes[key!] === value);
    const declared = new RegExp(`${name}: ([^;]+);`).exec(body!)?.[1];
    if (matches && declared !== undefined) found = declared;
  }
  return found ?? propertyAt(css, element.parent, name);
}

const hex = (value: { r: number; g: number; b: number }) => `#${[value.r, value.g, value.b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const same = (css: string, want: { r: number; g: number; b: number }) => [hex(want), `rgb(${want.r}, ${want.g}, ${want.b})`, `rgba(${want.r}, ${want.g}, ${want.b}, 1)`].map((text) => text.replaceAll(" ", "")).includes(css.toLowerCase().replaceAll(" ", ""));

/** Every layer, for every token the page writes, sees what the editor resolves at that layer. */
function checkEveryLayer(document: Document): number {
  const content = exportHtml(document, { format: "html" }).files[0]!.content;
  const css = /<style>\n?([\s\S]*?)<\/style>/.exec(content)![1]!;
  const tree = elements(content);
  let checked = 0;
  for (const layer of document.manifest.pages[0]!.nodes) {
    const element = tree.find((item) => item.attributes.class?.split(" ").includes(`lh-id-${layer.id.value}`));
    if (!element) continue;
    for (const token of document.tokens) {
      const name = `--lh-token-${token.id.value}`;
      if (!css.includes(`var(${name})`)) continue;
      const want = resolveToken(document.tokens, token.id, "light", modesAt(document, layer));
      if (!want.ok || want.value.typed.kind !== "color") throw new Error(token.name);
      const got = propertyAt(css, element, name)!;
      expect(same(got, want.value.typed.value), `${layer.name} ${token.name}: ${got} != ${hex(want.value.typed.value)}`).toBe(true);
      checked += 1;
    }
  }
  return checked;
}

describe("modes in the page export", () => {
  it("goes back to the default mode inside a frame that switched", () => {
    const document = doc([
      node("outer", null, ["inner", "a"], { modes: { brand: "south" } }),
      node("a", "outer", [], fill("ink")),
      node("inner", "outer", ["b"], { modes: { brand: "north" } }),
      node("b", "inner", [], fill("ink")),
      node("c", null, [], { kind: "rect", ...fill("ink") }),
    ], ["outer", "c"]);
    expect(checkEveryLayer(document)).toBeGreaterThanOrEqual(5);
  });

  it("follows a reference that crosses two axes, switched by two frames", () => {
    const document = doc([
      node("outer", null, ["inner", "a"], { modes: { brand: "south" } }),
      node("a", "outer", [], fill("accent")),
      node("inner", "outer", ["b", "back"], { modes: { density: "d2" } }),
      node("b", "inner", [], fill("accent")),
      node("back", "inner", ["c"], { modes: { brand: "north" } }),
      node("c", "back", [], fill("accent")),
      node("plain", null, ["d"], { modes: { density: "d2" } }),
      node("d", "plain", [], fill("accent")),
    ], ["outer", "plain"]);
    expect(checkEveryLayer(document)).toBeGreaterThanOrEqual(8);
  });

  it("takes the mode the page names, and names modes without characters that could leave the attribute", () => {
    const document = doc([node("root", null, ["a"]), node("a", "root", [], fill("ink"))], ["root"], { pageModes: { brand: "south" } });
    expect(checkEveryLayer(document)).toBeGreaterThanOrEqual(2);
    const content = exportHtml(document, { format: "html" }).files[0]!.content;
    expect(content).toContain('<div class="lh-document" data-lh-brand="poludnie-2"');
    expect(content).toContain('[data-lh-brand="poludnie-2"] {');
    // Nothing is written for an axis that nothing names.
    expect(content).not.toContain("data-lh-density");
  });

  it("switches inside an instance and inside one nested in it", () => {
    const components = [
      { id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root", null, ["chip-part"], { modes: { density: "d2" } }), node("chip-part", "chip-root", [], fill("accent"))] },
      { id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), overrides_whitelist: [], nodes: [node("card-root", null, ["card-chip", "card-part"]), node("card-part", "card-root", [], fill("accent")), node("card-chip", "card-root", [], { kind: "instance", component_ref: parseId("chip"), modes: { brand: "north" } })] },
    ];
    const document = doc([node("root", null, ["one"], { modes: { brand: "south" } }), node("one", "root", [], { kind: "instance", component_ref: parseId("card") })], ["root"], { components });
    const content = exportHtml(document, { format: "html" }).files[0]!.content;
    const css = /<style>\n?([\s\S]*?)<\/style>/.exec(content)![1]!;
    const tree = elements(content);
    const at = (part: string) => propertyAt(css, tree.find((item) => item.attributes.class?.split(" ").some((name) => name.startsWith("lh-id-") && name.endsWith(part)))!, "--lh-token-accent")!;
    // The part of the card stays in the brand of the frame; the chip goes back to the first brand and is compact.
    expect(same(at("__card-part"), rgb(10, 10, 10)), at("__card-part")).toBe(true);
    expect(same(at("__chip-part"), rgb(200, 200, 0)), at("__chip-part")).toBe(true);
  });

  it("writes the variant a variable chooses, and says so", () => {
    const components = [{ id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root", null, [])], variant_axes: [{ name: "tone", values: ["quiet", "loud"] }], variants: [{ combination: { tone: "quiet" }, properties: {} }, { combination: { tone: "loud" }, properties: { paint: { kind: "solid", r: 77, g: 0, b: 0, a: 255 } } }] }];
    const base = doc([node("root", null, ["one"]), node("one", "root", [], { kind: "instance", component_ref: parseId("chip"), variant_tokens: { tone: "tone" } })], ["root"], { components });
    const document = { ...base, tokens: [...base.tokens, { id: parseId("tone"), name: "tone", kind: { kind: "text" as const }, value: "loud", alias: null }] };
    const out = exportHtml(document, { format: "html" });
    expect(out.files[0]!.content).toContain("rgb(77,0,0)");
    expect(out.diagnostics.map((item) => item.ruleId)).toContain("VARIANT_WRITTEN_AS_CHOSEN");
  });

  it("carries the modes into the utility class export", () => {
    const document = doc([node("root", null, ["a"], { modes: { brand: "south" } }), node("a", "root", [], fill("ink"))], ["root"]);
    const content = exportTailwind(document).files.map((file) => file.content).join("\n");
    expect(content).toContain('data-lh-brand="poludnie-2"');
    expect(content).toContain('[data-lh-brand="poludnie-2"] {\n  --color-lh-ink: rgb(200,0,0);');
  });

  it("gives an icon in React the color of the mode it stands in", () => {
    const curve = { id: "c", p0: { x: 3, y: 3 }, p1: { x: 21, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 } };
    const icon = (id: string, parent: string) => node(id, parent, [], { ...fill("ink"), icon: { set: "lucide", name: "minus", version: "1", license: "ISC" }, surface: { curves: [curve], drawing_box: { width: 24, height: 24, line_width: 2 } } as Node["surface"] });
    const document = doc([node("root", null, ["plain", "card"]), icon("plain", "root"), node("card", "root", ["south"], { modes: { brand: "south" } }), icon("south", "card")], ["root"]);
    const page = exportReactProject(document).files.map((file) => file.content).join("\n");
    const colorOf = (id: string) => new RegExp(`lh-id-${id}[\\s\\S]*?color: ?"([^"]+)"`).exec(page)?.[1];
    expect(colorOf("plain")).toBe("var(--lh-token-ink, rgb(0,0,200))");
    // The project has the variable for the first mode only, and no element there says its mode.
    expect(colorOf("south")).toBe("rgb(200,0,0)");
  });
});
