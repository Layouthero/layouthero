import * as React from "react";
import { describe, expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { componentPictureKeys } from "./componentPictureKey.ts";
import { keep, useComponentPictures, type ComponentPicture } from "./useComponentPictures.ts";
import { instanceOf, makeDsDoc, textCard } from "./dsUi.fixture.tsx";

const color = (id: string, value: string, dark?: string): Token =>
  ({ id: parseId(id), name: id, kind: { kind: "color" }, value, alias: null, ...(dark ? { modes: { dark } } : {}) }) as Token;

const filled = (component: Component, token: string): Component => ({
  ...component,
  nodes: component.nodes.map((node, index) => (index === 0 ? { ...node, paint: { kind: "token", token_id: parseId(token) } as Node["paint"] } : node)),
});

const nesting = (component: Component, inner: string): Component => ({
  ...component,
  nodes: component.nodes.map((node, index) =>
    index === 1 ? { ...instanceOf(node.id.value, inner), parent_id: node.parent_id } : node,
  ),
});

const project = (components: Component[], tokens: Token[] = []): Document => ({ ...makeDsDoc({ components, nodes: [] }), tokens });

const keyOf = (document: Document, id: string, input: Partial<Parameters<typeof componentPictureKeys>[1]> = {}) =>
  componentPictureKeys(document, { theme: "light", density: 1, assetUrls: {}, ...input })(
    document.components.find((component) => component.id.value === id)!,
  );

describe("the key of a kept component picture", () => {
  const card = () => textCard("card", "Card", "Card");
  const badge = () => textCard("badge", "Badge", "New");
  const other = () => textCard("other", "Other", "Other");

  it("does not change with another component or a token it does not use", () => {
    const before = project([card(), other()], [color("brand", "#112233"), color("unused", "#000000")]);
    const after = project([card(), textCard("other", "Other", "Changed")], [color("brand", "#112233"), color("unused", "#ffffff")]);
    expect(keyOf(after, "card")).toBe(keyOf(before, "card"));
    expect(keyOf(after, "other")).not.toBe(keyOf(before, "other"));
  });

  it("changes with a component it contains, through all levels", () => {
    const chain = (text: string) =>
      project([nesting(card(), "middle"), nesting(textCard("middle", "Middle", "m"), "badge"), textCard("badge", "Badge", text)]);
    expect(keyOf(chain("Sale"), "card")).not.toBe(keyOf(chain("New"), "card"));
  });

  it("changes with the value of a token it uses, in the theme it is drawn in", () => {
    const at = (light: string, dark: string) => project([filled(card(), "brand")], [color("brand", light, dark)]);
    expect(keyOf(at("#111111", "#eeeeee"), "card")).not.toBe(keyOf(at("#222222", "#eeeeee"), "card"));
    // The key holds the stored form, not only the resolved value: the dark value counts even in the light drawing.
    expect(keyOf(at("#111111", "#eeeeee"), "card")).not.toBe(keyOf(at("#111111", "#dddddd"), "card"));
    expect(keyOf(at("#111111", "#eeeeee"), "card", { theme: "dark" })).not.toBe(keyOf(at("#111111", "#dddddd"), "card", { theme: "dark" }));
  });

  it("changes with a saved style a layer names, appearance and effects", () => {
    const style = (red: number, shadowBlur: number) => ([
      { id: parseId("card-style"), name: "Card", kind: "appearance" as const, fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: { r: red, g: 2, b: 3, a: 255 } } }] },
      { id: parseId("lifted"), name: "Lifted", kind: "effects" as const, shadows: [{ id: "s", visible: true, kind: "outer" as const, blur: shadowBlur, spread: 0, offset_x: 0, offset_y: 1, color: { r: 0, g: 0, b: 0, a: 255 } }] },
    ]) as Document["styles"];
    const styled = (styles: Document["styles"]) => ({
      ...project([{ ...card(), nodes: card().nodes.map((node, index) => (index === 0 ? { ...node, style: "card-style", effect_style: "lifted" } : node)) }]),
      styles,
    });
    const base = styled(style(1, 4));
    expect(keyOf(styled(style(9, 4)), "card")).not.toBe(keyOf(base, "card"));
    expect(keyOf(styled(style(1, 9)), "card")).not.toBe(keyOf(base, "card"));
    // A style no layer of the component names does not move the key.
    expect(keyOf({ ...base, styles: [...(base.styles ?? []), { id: parseId("unused"), name: "Unused", kind: "appearance" as const }] }, "card")).toBe(keyOf(base, "card"));
  });

  it("changes with a token a saved style uses, and finds a style named in any text", () => {
    const style = [
      { id: parseId("card-style"), name: "Card", kind: "appearance" as const, fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: { r: 1, g: 2, b: 3, a: 255 }, color_token: "brand" } }] },
    ] as Document["styles"];
    const at = (value: string) => ({
      ...project([{ ...card(), nodes: card().nodes.map((node, index) => (index === 0 ? { ...node, overrides: { styleRef: "card-style" } } : node)) }], [color("brand", value)]),
      styles: style,
    });
    expect(keyOf(at("#111111"), "card")).not.toBe(keyOf(at("#222222"), "card"));
  });

  it("changes with a value in a mode other than the resolved one, and with the collection default", () => {
    const collections = (def: string) => [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }], default_mode: def }] as Document["token_collections"];
    const token = (south: number, def: string) => ({
      id: parseId("gap"), name: "gap", kind: { kind: "number" as const }, value: 8, alias: null, collection: parseId("brand"), mode_values: { south: { value: south } },
    }) as Token;
    const doc = (south: number, def: string, mode?: string) => ({
      ...project([{ ...card(), nodes: card().nodes.map((node, index) => (index === 0 ? { ...node, token_bindings: { width: parseId("gap") }, ...(mode ? { modes: { brand: mode } } : {}) } : node)) }], [token(south, def)]),
      token_collections: collections(def),
    });
    // No mode is resolved for the picture, yet a non-default value moves the key.
    expect(keyOf(doc(4, "north"), "card")).not.toBe(keyOf(doc(6, "north"), "card"));
    // The default mode of the collection moves the key too, with and without a mode on the layer.
    expect(keyOf(doc(4, "north"), "card")).not.toBe(keyOf(doc(4, "south"), "card"));
    expect(keyOf(doc(4, "north", "south"), "card")).not.toBe(keyOf(doc(6, "north", "south"), "card"));
    expect(keyOf(doc(4, "north", "south"), "card")).not.toBe(keyOf(doc(4, "north"), "card"));
  });

  it("follows an alias through a mode value, not only through the resolved one", () => {
    const base = (value: number) => ({
      ...project([], [
        { id: parseId("target"), name: "target", kind: { kind: "number" as const }, value, alias: null, collection: parseId("brand") } as Token,
        { id: parseId("pick"), name: "pick", kind: { kind: "number" as const }, value: 1, alias: null, collection: parseId("brand"), mode_values: { south: { alias: "target" } } } as Token,
      ]),
      token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }] as Document["token_collections"],
    });
    const used = (doc: Document) => ({ ...doc, components: [{ ...card(), nodes: card().nodes.map((node, index) => (index === 0 ? { ...node, token_bindings: { width: parseId("pick") } } : node)) }] });
    expect(keyOf(used(base(10)), "card")).not.toBe(keyOf(used(base(11)), "card"));
  });

  it("changes with an icon a layer was made from, its record and its curves", () => {
    const icon = (version: string, x: number) => ({
      ...card(),
      nodes: card().nodes.map((node, index) => (index === 0 ? { ...node, icon: { set: "lucide", name: "house", version, license: "ISC" }, surface: { drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [{ id: "c", p0: { x, y: 2 }, c1: { x: 9, y: 2 }, c2: { x: 15, y: 2 }, p1: { x: 22, y: 2 } }] } } : node)),
    });
    expect(keyOf(project([icon("1", 2)]), "card")).not.toBe(keyOf(project([icon("2", 2)]), "card"));
    expect(keyOf(project([icon("1", 2)]), "card")).not.toBe(keyOf(project([icon("1", 3)]), "card"));
  });

  it("changes with a preferred component of a slot, and with that component", () => {
    const withSlot = (preferred: string[]) => ({
      ...textCard("host", "Host", "Host"),
      slots: [{ name: "content", id: "main", node_id: parseId("host-root"), allowed_kinds: ["frame"], preferred: preferred.map((id) => parseId(id)) }],
    });
    const doc = (preferred: string[], text: string) => project([withSlot(preferred), textCard("pref", "Pref", text)]);
    expect(keyOf(doc(["pref"], "A"), "host")).not.toBe(keyOf(doc(["pref"], "B"), "host"));
    expect(keyOf(doc(["pref"], "A"), "host")).not.toBe(keyOf(doc([], "A"), "host"));
  });

  it("changes when a project font the component uses changes, not only when it arrives", () => {
    const font = (family: string) => ({ sha256: "d".repeat(64), family, name: "D.ttf", weight: 400, license: "OFL", source: { kind: "file" as const } });
    const doc = (family: string) => ({ ...project([textCard("card", "Card", "Card")], []), fonts: [font(family)] });
    expect(keyOf(doc("Own"), "card")).not.toBe(keyOf(doc("Other"), "card"));
  });

  it("follows the alias of a token", () => {
    const at = (value: string) =>
      project([filled(card(), "action")], [color("brand", value), { ...color("action", value), alias: parseId("brand") }]);
    expect(keyOf(at("#111111"), "card")).not.toBe(keyOf(at("#222222"), "card"));
  });

  it("changes with a picture that arrives later, a project font and the pixel ratio", () => {
    const sha = "a".repeat(64);
    const withImage = project([{ ...card(), nodes: card().nodes.map((node, index) => (index === 1 ? { ...node, asset_ref: sha } : node)) }]);
    const plain = keyOf(withImage, "card");
    expect(keyOf(withImage, "card", { assetUrls: { [sha]: "data:image/png;base64,AAAA" } })).not.toBe(plain);
    expect(keyOf(withImage, "card", { assetUrls: { ["b".repeat(64)]: "data:image/png;base64,AAAA" } })).toBe(plain);
    expect(keyOf({ ...withImage, fonts: [{ sha256: "c".repeat(64), family: "Own" }] as Document["fonts"] }, "card")).not.toBe(plain);
    expect(keyOf(withImage, "card", { density: 2 })).not.toBe(plain);
  });
});

describe("the kept pictures", () => {
  it("keeps at most a thousand, and the one asked for again is not the one that goes", () => {
    const cache = new Map<string, ComponentPicture | null>();
    const picture: ComponentPicture = { src: "data:", width: 1, height: 1 };
    for (let at = 0; at < 1000; at++) keep(cache, `k${at}`, picture);
    keep(cache, "k0", picture);
    keep(cache, "new", picture);
    expect(cache.size).toBe(1000);
    expect(cache.has("k0")).toBe(true);
    expect(cache.has("k1")).toBe(false);
  });
});

/** A renderer that counts what it draws. */
function counting() {
  const drawn: string[] = [];
  const renderer = {
    projectShapes: (document: Document, width: number, height: number) => {
      drawn.push(document.manifest.pages[0]!.nodes[0]!.component_ref!.value);
      return { png: new Uint8Array([1]), rgba: new Uint8Array(4), width, height, nodes: [] };
    },
    dispose: () => undefined,
  } as unknown as RustRenderer;
  return { drawn, load: async () => renderer };
}

const Pictures: React.FC<{ document: Document; load: () => Promise<RustRenderer>; wanted?: ReadonlySet<string> }> = ({ document, load, wanted }) => {
  const pictures = useComponentPictures({ document, loadRenderer: load, wanted });
  return <p data-testid="have">{Object.keys(pictures).sort().join(",")}</p>;
};

describe("component pictures", () => {
  const cards = (...texts: string[]) => project(texts.map((text, index) => textCard(`c${index}`, `Card ${index}`, text)));

  it("draws only what is wanted", async () => {
    const { drawn, load } = counting();
    const view = render(<Pictures document={cards("a", "b", "c")} load={load} wanted={new Set(["c0", "c2"])} />);
    await waitFor(() => expect(view.getByTestId("have")).toHaveTextContent("c0,c2"));
    expect(drawn).toEqual(["c0", "c2"]);
  });

  it("draws again only the component that changed, also after being closed", async () => {
    const { drawn, load } = counting();
    const first = cards("a", "b");
    const view = render(<Pictures document={first} load={load} />);
    await waitFor(() => expect(view.getByTestId("have")).toHaveTextContent("c0,c1"));
    drawn.length = 0;
    view.rerender(<Pictures document={{ ...first, components: [first.components[0]!, textCard("c1", "Card 1", "changed")] }} load={load} />);
    await waitFor(() => expect(drawn).toEqual(["c1"]));
    view.unmount();
    drawn.length = 0;
    const again = render(<Pictures document={first} load={load} />);
    await waitFor(() => expect(again.getByTestId("have")).toHaveTextContent("c0,c1"));
    expect(drawn).toEqual([]);
  });
});
