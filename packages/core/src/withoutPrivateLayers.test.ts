import { describe, expect, it } from "vitest";
import {
  PINNED_FONT_ID,
  createLibraryRelease,
  parseDocumentJson,
  parseId,
  toJson,
  withoutPrivateLayers,
  type Component,
  type Document,
  type Node,
  type Page,
} from "./index";

function layer(
  id: string,
  kind: Node["kind"] = "frame",
  parent: string | null = null,
  extra: Partial<Node> = {},
): Node {
  return {
    id: parseId(id),
    kind,
    name: extra.name ?? id,
    parent_id: parent ? parseId(parent) : null,
    children: extra.children ?? [],
    visible: extra.visible ?? true,
    locked: false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: extra.component_ref ?? null,
    overrides: extra.overrides ?? {},
    semantic_role: extra.semantic_role ?? null,
    ...(extra.text !== undefined ? { text: extra.text } : {}),
    ...(extra.surface !== undefined ? { surface: extra.surface } : {}),
    ...(extra.token_bindings !== undefined ? { token_bindings: extra.token_bindings } : {}),
    ...(extra.fill_color_opacity !== undefined ? { fill_color_opacity: extra.fill_color_opacity } : {}),
    ...(extra.style !== undefined ? { style: extra.style } : {}),
    ...(extra.effect_style !== undefined ? { effect_style: extra.effect_style } : {}),
    ...(extra.modes !== undefined ? { modes: extra.modes } : {}),
    ...(extra.variant_tokens !== undefined ? { variant_tokens: extra.variant_tokens } : {}),
  };
}

const text = (id: string, parent: string | null, characters: string, extra: Partial<Node> = {}): Node =>
  layer(id, "text", parent, { text: { characters, font_size: 14, font_id: PINNED_FONT_ID }, ...extra });

const instance = (id: string, of: string, parent: string | null = null, extra: Partial<Node> = {}): Node =>
  layer(id, "instance", parent, { component_ref: parseId(of), ...extra });

function component(id: string, name: string, rootId: string, nodes: Node[], extra: Partial<Component> = {}): Component {
  return {
    id: parseId(id),
    name,
    root_node_id: parseId(rootId),
    nodes,
    overrides_whitelist: extra.overrides_whitelist ?? [],
    ...(extra.locked_overrides !== undefined ? { locked_overrides: extra.locked_overrides } : {}),
    ...(extra.variant_axes !== undefined ? { variant_axes: extra.variant_axes } : {}),
    ...(extra.variants !== undefined ? { variants: extra.variants } : {}),
    ...(extra.properties !== undefined ? { properties: extra.properties } : {}),
    ...(extra.nested_properties !== undefined ? { nested_properties: extra.nested_properties } : {}),
    ...(extra.slots !== undefined ? { slots: extra.slots } : {}),
    ...(extra.deprecation !== undefined ? { deprecation: extra.deprecation } : {}),
  };
}

function page(id: string, name: string, nodes: Node[], extra: Partial<Page> = {}): Page {
  return {
    id: parseId(id),
    name,
    nodes,
    ordered_root_ids: extra.ordered_root_ids ?? nodes.filter((n) => n.parent_id === null).map((n) => n.id),
    ...(extra.sections !== undefined ? { sections: extra.sections } : {}),
    ...(extra.prototype !== undefined ? { prototype: extra.prototype } : {}),
    ...(extra.modes !== undefined ? { modes: extra.modes } : {}),
  };
}

function doc(pages: Page[], components: Component[] = [], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Private test",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages,
      active_branch: null,
      revision: 7,
    },
    tokens: [],
    components,
    ...extra,
  };
}

function expectPublicValid(result: ReturnType<typeof withoutPrivateLayers>): void {
  expect(parseDocumentJson(toJson(result.document)).ok).toBe(true);
  expect(result.document.manifest.revision).toBe(7);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe("withoutPrivateLayers", () => {
  it("leaves out a private page subtree and lists only its outermost layer", () => {
    const document = doc([
      page("page-1", "Home", [
        layer("public", "frame", null, { children: [parseId("public-text")] }),
        text("public-text", "public", "Hello"),
        layer("secret", "frame", null, { children: [parseId("secret-child")], semantic_role: "private", name: "SECRET frame" }),
        text("secret-child", "secret", "SECRET inside", { children: [parseId("secret-child-2")] }),
        layer("secret-child-2", "rect", "secret-child"),
      ]),
    ]);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left).toEqual([
      { id: "secret", name: "SECRET frame", where: "page", holderId: "page-1", holderName: "Home", inside: 2 },
    ]);
  });

  it("returns the very same document when nothing is private, hidden layers included", () => {
    const document = doc([
      page("page-1", "Home", [
        layer("public", "frame", null, { children: [parseId("hidden")] }),
        text("hidden", "public", "Hidden but kept", { visible: false }),
      ]),
    ]);
    const result = withoutPrivateLayers(document);
    expect(result.document).toBe(document);
    expect(result.left).toEqual([]);
  });

  it("leaves the input untouched, even frozen", () => {
    const document = deepFreeze(
      doc([
        page("page-1", "Home", [
          layer("public", "frame", null, { children: [parseId("public-text")] }),
          text("public-text", "public", "Hello"),
          text("secret", null, "SECRET text", { semantic_role: "confidential" }),
        ]),
      ]),
    );
    const snapshot = JSON.stringify(document);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(document)).toBe(snapshot);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
  });

  it("removes a private part of a component used three times, with overrides and property values that name it", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-secret")] }),
      text("card-title", "card-root", "Title"),
      text("card-secret", "card-root", "SECRET card secret", { semantic_role: "private" }),
    ], {
      overrides_whitelist: ["card-secret.text.characters"],
      properties: [
        { name: "secretLabel", type: "text", default: "SECRET default", target: "card-secret.text.characters" },
        { name: "title", type: "text", default: "Title", target: "card-title.text.characters" },
      ],
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [
        { combination: { tone: "a" }, properties: {} },
        { combination: { tone: "b" }, properties: { "card-secret.text.characters": "SECRET variant" } },
      ],
    });
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use-1", "comp-card", null, {
            overrides: { "card-secret.text.characters": "SECRET override", secretLabel: "SECRET via property", title: "Kept" },
          }),
          instance("use-2", "comp-card"),
          instance("use-3", "comp-card"),
        ]),
      ],
      [comp],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left).toEqual([
      { id: "card-secret", name: "card-secret", where: "component", holderId: "comp-card", holderName: "Card", inside: 0 },
    ]);
    const kept = result.document.components.find((c) => c.id.value === "comp-card")!;
    expect(kept.properties!.map((p) => p.name)).toEqual(["title"]);
    expect(kept.overrides_whitelist).toEqual([]);
    expect(kept.variants![1]!.properties).toEqual({});
    expect(result.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "use-1")!.overrides).toEqual({ title: "Kept" });
  });

  it("removes overrides that run through a nested instance to a private layer", () => {
    const inner = component("comp-inner", "Inner", "inner-root", [
      layer("inner-root", "frame", null, { children: [parseId("inner-secret")] }),
      text("inner-secret", "inner-root", "SECRET inner", { semantic_role: "private" }),
    ], { overrides_whitelist: ["inner-secret.text.characters"] });
    const outer = component("comp-outer", "Outer", "outer-root", [
      layer("outer-root", "frame", null, { children: [parseId("inner-inst")] }),
      instance("inner-inst", "comp-inner", "outer-root"),
    ]);
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use", "comp-outer", null, { overrides: { "inner-inst/inner-secret.text.characters": "SECRET nested" } }),
        ]),
      ],
      [outer, inner],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left).toEqual([
      { id: "inner-secret", name: "inner-secret", where: "component", holderId: "comp-inner", holderName: "Inner", inside: 0 },
    ]);
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({});
  });

  it("removes new look values, allow-list entries and locks that name a private layer", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-secret")] }),
      text("card-title", "card-root", "Title"),
      layer("card-secret", "rect", "card-root", { semantic_role: "private" }),
    ], {
      overrides_whitelist: ["card-secret.surface.fills", "card-secret.paint", "card-title.text.characters"],
      locked_overrides: ["card-secret.surface.fills", "card-title.text.characters"],
    });
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use-1", "comp-card", null, {
            overrides: {
              "card-secret.surface.fills": [{ id: "secret-fill", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 1, b: 1, a: 255 } } }],
              "card-title.text.characters": "Kept",
            },
          }),
        ]),
      ],
      [comp],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("secret-fill");
    expectPublicValid(result);
    const kept = result.document.components.find((c) => c.id.value === "comp-card")!;
    expect(kept.overrides_whitelist).toEqual(["card-title.text.characters"]);
    expect(kept.locked_overrides).toEqual(["card-title.text.characters"]);
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({ "card-title.text.characters": "Kept" });
  });

  it("drops a picture that only a value on a private layer names", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-secret")] }),
      text("card-title", "card-root", "Title"),
      layer("card-secret", "image", "card-root", { semantic_role: "private", asset_ref: "pic-secret" }),
    ], { overrides_whitelist: ["card-secret.asset_ref", "card-title.text.characters"] });
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use-1", "comp-card", null, {
            overrides: { "card-secret.asset_ref": "pic-secret", "card-title.text.characters": "Kept" },
          }),
        ]),
      ],
      [comp],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("pic-secret");
    expectPublicValid(result);
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({ "card-title.text.characters": "Kept" });
  });

  it("takes a private layer's look with it: its picture file and its font", () => {
    const inner = component("comp-inner", "Inner", "inner-root", [
      layer("inner-root", "frame", null, { children: [parseId("secret-text"), parseId("secret-pic")] }),
      text("secret-text", "inner-root", "Secret", { semantic_role: "private" }),
      layer("secret-pic", "image", "inner-root", { semantic_role: "private", asset_ref: "pic-secret" }),
    ], { overrides_whitelist: ["secret-text.text.font_id", "secret-pic.asset_ref", "secret-text.text.characters"] });
    const outer = component("comp-outer", "Outer", "outer-root", [
      layer("outer-root", "frame", null, { children: [parseId("nest")] }),
      layer("nest", "instance", "outer-root", { component_ref: parseId("comp-inner") }),
    ], { overrides_whitelist: ["nest/secret-text.text.font_id", "nest/secret-pic.asset_ref", "nest/secret-text.text.characters"] });
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use-1", "comp-outer", null, {
            overrides: {
              "nest/secret-text.text.font_id": "font-secret",
              "nest/secret-pic.asset_ref": "pic-secret",
              "nest/secret-text.text.characters": "Secret kept out",
            },
          }),
        ]),
      ],
      [outer, inner],
    );
    const result = withoutPrivateLayers(document);
    const json = JSON.stringify(result.document);
    expect(json).not.toContain("font-secret");
    expect(json).not.toContain("pic-secret");
    expect(json).not.toContain("Secret kept out");
    expectPublicValid(result);
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({});
  });

  it("leaves out an instance whose component root is private, through a nested instance", () => {
    const secret = component("comp-secret", "Secret", "secret-root", [
      layer("secret-root", "frame", null, { children: [parseId("secret-child")], semantic_role: "private", name: "SECRET root" }),
      text("secret-child", "secret-root", "SECRET child"),
    ]);
    const outer = component("comp-outer", "Outer", "outer-root", [
      layer("outer-root", "frame", null, { children: [parseId("nested-inst")] }),
      instance("nested-inst", "comp-secret", "outer-root"),
    ]);
    const document = doc(
      [page("page-1", "Home", [instance("use", "comp-outer")])],
      [outer, secret],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left.map((entry) => entry.id)).toEqual(["nested-inst", "secret-root"]);
    expect(result.document.components.map((c) => c.id.value)).toEqual(["comp-outer"]);
  });

  it("uses the pinned release: a component that is private only there leaves out its instances", () => {
    const live = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title")] }),
      text("card-title", "card-root", "Title"),
    ]);
    const released = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title")], semantic_role: "private", name: "SECRET release root" }),
      text("card-title", "card-root", "SECRET release title"),
    ]);
    const release = createLibraryRelease("1.0.0", [released], null);
    const document = doc(
      [page("page-1", "Home", [instance("use", "comp-card")])],
      [live],
      { library: { releases: [release], pin: "1.0.0" } },
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expect("library" in result.document).toBe(false);
    expect(result.document.manifest.pages[0]!.nodes).toEqual([]);
    expectPublicValid(result);
  });

  it("uses the pinned release: a component private only in the live library stays in when the release is public", () => {
    const live = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title")], semantic_role: "private", name: "SECRET live root" }),
      text("card-title", "card-root", "SECRET live title"),
    ]);
    const released = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title")] }),
      text("card-title", "card-root", "Public title"),
    ]);
    const release = createLibraryRelease("1.0.0", [released], null);
    const document = doc(
      [page("page-1", "Home", [instance("use", "comp-card")])],
      [live],
      { library: { releases: [release], pin: "1.0.0" } },
    );
    const result = withoutPrivateLayers(document);
    // Nothing is private in the document in use, but the stored library still holds the private
    // version: the document in use comes back without its library, with an empty `left`.
    expect(result.left).toEqual([]);
    expect(result.document).not.toBe(document);
    expect("library" in result.document).toBe(false);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expect(result.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["use"]);
    expect(result.document.components[0]!.nodes[1]!.text!.characters).toBe("Public title");
    expectPublicValid(result);
  });

  it("leaves the library out when only a release that is not pinned is private", () => {
    const publicComponent = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title")] }),
      text("card-title", "card-root", "Title"),
    ]);
    const secretComponent = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title")], semantic_role: "private", name: "SECRET release root" }),
      text("card-title", "card-root", "SECRET release title"),
    ]);
    const pinned = createLibraryRelease("1.0.0", [publicComponent], null);
    const other = createLibraryRelease("2.0.0", [secretComponent], pinned);
    const document = doc(
      [page("page-1", "Home", [instance("use", "comp-card")])],
      [publicComponent],
      { library: { releases: [pinned, other], pin: "1.0.0" } },
    );
    const result = withoutPrivateLayers(document);
    expect(result.left).toEqual([]);
    expect(result.document).not.toBe(document);
    expect("library" in result.document).toBe(false);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
  });

  it("leaves out a layer whose mask is private", () => {
    const document = doc([
      page("page-1", "Home", [
        layer("masked", "frame", null, { children: [parseId("masked-text")], surface: { mask: { kind: "alpha", mask_id: "masker" } } }),
        text("masked-text", "masked", "Masked"),
        text("masker", null, "SECRET mask", { semantic_role: "private" }),
      ]),
    ]);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left.map((entry) => entry.id)).toEqual(["masked", "masker"]);
  });

  it("leaves out a boolean shape whose argument is private", () => {
    const document = doc([
      page("page-1", "Home", [
        layer("shape", "frame", null, { children: [parseId("arg")], surface: { boolean: { op: "union", argument_ids: ["arg"] } } }),
        layer("arg", "rect", "shape", { semantic_role: "private", name: "SECRET argument" }),
      ]),
    ]);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left).toEqual([
      { id: "shape", name: "shape", where: "page", holderId: "page-1", holderName: "Home", inside: 1 },
    ]);
  });

  it("keeps an empty page when its only root is private", () => {
    const document = doc([
      page("page-1", "Home", [
        layer("only", "frame", null, { semantic_role: "private", name: "SECRET only root" }),
      ]),
    ]);
    const result = withoutPrivateLayers(document);
    expect(result.document.manifest.pages).toHaveLength(1);
    expect(result.document.manifest.pages[0]!.nodes).toEqual([]);
    expect(result.document.manifest.pages[0]!.ordered_root_ids).toEqual([]);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
  });

  it("leaves out layers placed in an instance whose slot host is private", () => {
    const comp = component("comp-slot", "Slotted", "slot-root", [
      layer("slot-root", "frame", null, { children: [parseId("host")] }),
      layer("host", "frame", "slot-root", { semantic_role: "private", name: "SECRET host" }),
    ], {
      slots: [{ name: "content", node_id: parseId("host"), allowed_kinds: ["text", "frame"] }],
    });
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use", "comp-slot", null, { children: [parseId("placed")] }),
          text("placed", "use", "Placed text"),
        ]),
      ],
      [comp],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.left.map((entry) => entry.id)).toEqual(["placed", "host"]);
    const kept = result.document.components.find((c) => c.id.value === "comp-slot")!;
    expect(kept.slots).toEqual([]);
    expect(result.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["use"]);
  });

  it("leaves out every fill of an instance whose slot host is private, and stops", () => {
    const comp = component("comp-slot", "Slotted", "slot-root", [
      layer("slot-root", "frame", null, { children: [parseId("host")] }),
      layer("host", "frame", "slot-root", { semantic_role: "private", name: "SECRET host" }),
    ], {
      slots: [{ name: "content", node_id: parseId("host"), allowed_kinds: ["text", "frame"] }],
    });
    const document = doc(
      [
        page("page-1", "Home", [
          instance("use", "comp-slot", null, { children: [parseId("placed"), parseId("placed-2")] }),
          text("placed", "use", "Placed text", { children: [parseId("placed-child")] }),
          text("placed-child", "placed", "Nested placed"),
          text("placed-2", "use", "Second placed"),
        ]),
      ],
      [comp],
    );
    const result = withoutPrivateLayers(document);
    expect(result.left).toEqual([
      { id: "placed", name: "placed", where: "page", holderId: "page-1", holderName: "Home", inside: 1 },
      { id: "placed-2", name: "placed-2", where: "page", holderId: "page-1", holderName: "Home", inside: 0 },
      { id: "host", name: "SECRET host", where: "component", holderId: "comp-slot", holderName: "Slotted", inside: 0 },
    ]);
    expect(result.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["use"]);
    expectPublicValid(result);
  });

  it("removes override values for a private layer even when the key is not on the whitelist", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-secret")] }),
      text("card-secret", "card-root", "SECRET card secret", { semantic_role: "private" }),
    ]);
    const document = doc(
      [page("page-1", "Home", [
        instance("use", "comp-card", null, { overrides: { "card-secret.text.characters": "SECRET not whitelisted" } }),
      ])],
      [comp],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({});
    expectPublicValid(result);
  });

  it("removes nested override values for a private layer even when the key cannot be resolved", () => {
    const inner = component("comp-inner", "Inner", "inner-root", [
      layer("inner-root", "frame", null, { children: [parseId("inner-secret")] }),
      text("inner-secret", "inner-root", "SECRET inner", { semantic_role: "private" }),
    ]);
    const secret = component("comp-secret", "Secret", "secret-root", [
      layer("secret-root", "frame", null, { semantic_role: "private", name: "SECRET root" }),
    ]);
    const outer = component("comp-outer", "Outer", "outer-root", [
      layer("outer-root", "frame", null, { children: [parseId("inner-inst"), parseId("secret-inst")] }),
      instance("inner-inst", "comp-inner", "outer-root"),
      instance("secret-inst", "comp-secret", "outer-root"),
    ]);
    const document = doc(
      [page("page-1", "Home", [
        instance("use", "comp-outer", null, {
          overrides: {
            "inner-inst/inner-secret.text.characters": "SECRET nested not whitelisted",
            "secret-inst/unknown-key": "SECRET behind the instance",
          },
        }),
      ])],
      [outer, inner, secret],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({});
    expectPublicValid(result);
  });

  it("drops nested keys in the whitelist, variant properties and property targets that name a private layer", () => {
    const inner = component("comp-inner", "Inner", "inner-root", [
      layer("inner-root", "frame", null, { children: [parseId("inner-secret")] }),
      text("inner-secret", "inner-root", "SECRET inner", { semantic_role: "private" }),
    ]);
    const outer = component("comp-outer", "Outer", "outer-root", [
      layer("outer-root", "frame", null, { children: [parseId("inner-inst")] }),
      instance("inner-inst", "comp-inner", "outer-root"),
    ], {
      overrides_whitelist: ["inner-inst/inner-secret.text.characters"],
      properties: [
        { name: "secretLabel", type: "text", default: "SECRET prop", target: "inner-inst/inner-secret.text.characters" },
      ],
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [
        { combination: { tone: "a" }, properties: {} },
        { combination: { tone: "b" }, properties: { "inner-inst/inner-secret.text.characters": "SECRET variant" } },
      ],
    });
    const document = doc(
      [page("page-1", "Home", [instance("use", "comp-outer")])],
      [outer, inner],
    );
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    const kept = result.document.components.find((c) => c.id.value === "comp-outer")!;
    expect(kept.overrides_whitelist).toEqual([]);
    expect(kept.properties).toEqual([]);
    expect(kept.variants![1]!.properties).toEqual({});
    expectPublicValid(result);
  });

  it("drops prototype links and the start frame that name a private layer, and filters sections", () => {
    const document = doc([
      page("page-1", "Home", [
        layer("public-frame", "frame", null, { children: [parseId("public-text")] }),
        text("public-text", "public-frame", "Hello"),
        layer("secret-frame", "frame", null, { semantic_role: "private", name: "SECRET frame" }),
      ], {
        sections: [{ id: parseId("sec-1"), name: "Screens", frame_ids: [parseId("public-frame"), parseId("secret-frame")] }],
        prototype: {
          start_frame_id: parseId("secret-frame"),
          links: [
            { id: parseId("link-1"), source_node_id: parseId("public-text"), trigger: "click", target_frame_id: parseId("secret-frame") },
            { id: parseId("link-2"), source_node_id: parseId("secret-frame"), trigger: "click", target_frame_id: parseId("public-frame") },
          ],
        },
      }),
    ]);
    const result = withoutPrivateLayers(document);
    const kept = result.document.manifest.pages[0]!;
    expect(kept.prototype).toEqual({ links: [] });
    expect(kept.sections![0]!.frame_ids.map((id) => id.value)).toEqual(["public-frame"]);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
  });

  it("removes quality reviews of private layers and keeps the others", () => {
    const document = doc(
      [
        page("page-1", "Home", [
          layer("public", "frame"),
          text("secret", null, "SECRET text", { semantic_role: "private" }),
        ]),
      ],
      [],
      {
        quality_reviews: [
          { rule: "R1", node_id: parseId("public"), fingerprint: "fp-1", actor: "owner", at: "2026-12-21T00:00:00Z" },
          { rule: "R1", node_id: parseId("secret"), fingerprint: "fp-2", actor: "owner", at: "2026-12-21T00:00:00Z" },
        ],
      },
    );
    const result = withoutPrivateLayers(document);
    expect(result.document.quality_reviews!.map((r) => r.node_id.value)).toEqual(["public"]);
    expectPublicValid(result);
  });

  it("clears a deprecation replacement and slot allowance that name a removed component", () => {
    const secret = component("comp-secret", "Secret", "secret-root", [
      layer("secret-root", "frame", null, { semantic_role: "private", name: "SECRET root" }),
    ]);
    const holder = component("comp-holder", "Holder", "holder-root", [
      layer("holder-root", "frame", null, { children: [parseId("holder-host")] }),
      layer("holder-host", "frame", "holder-root"),
    ], {
      slots: [{ name: "content", node_id: parseId("holder-host"), allowed_kinds: ["instance"], allowed_components: [parseId("comp-secret")] }],
      deprecation: { message: "Use something else", replacement_id: parseId("comp-secret"), date: "2026-12-21" },
    });
    const document = doc([page("page-1", "Home", [])], [holder, secret]);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    const kept = result.document.components.find((c) => c.id.value === "comp-holder")!;
    expect(kept.slots![0]!.allowed_components).toEqual([]);
    expect(kept.deprecation!.replacement_id).toBeNull();
  });

  it("leaves out a private layer shown by a visible variable, with the 0.3.1 bindings and surface item tokens", () => {
    const surface = {
      fills: [
        { id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 9, g: 9, b: 9, a: 255 }, color_token: "tok-ink", color_opacity: 0.5 } },
        { id: "fill-2", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "stop-1", offset: 0, color: { r: 1, g: 1, b: 1, a: 255 }, color_token: "tok-ink" }] } } },
      ],
      strokes: [{ id: "stroke-1", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 2, g: 2, b: 2, a: 255 }, color_token: "tok-ink", width_token: "tok-thick" }],
      shadows: [{ id: "shadow-1", visible: true, kind: "outer" as const, offset_x: 1, offset_y: 2, blur: 3, spread: 0, color: { r: 3, g: 3, b: 3, a: 255 }, color_token: "tok-ink" }],
    } as unknown as NonNullable<Node["surface"]>;
    const document = doc([
      page("page-1", "Home", [
        text("public", null, "Hello"),
        text("secret", null, "SECRET shown by a variable", {
          name: "SECRET frame",
          semantic_role: "private",
          visible: false,
          token_bindings: {
            visible: parseId("tok-show"),
            characters: parseId("tok-words"),
            font_family: parseId("tok-face"),
            font_weight: parseId("tok-weight"),
            text_case: parseId("tok-case"),
            opacity: parseId("tok-opacity"),
            rotation: parseId("tok-tilt"),
            shadow: parseId("tok-lift"),
          },
          surface,
          fill_color_opacity: 0.25,
        }),
      ]),
    ], [], {
      tokens: [
        { id: parseId("tok-show"), name: "show", kind: { kind: "boolean" }, value: true, alias: null },
        { id: parseId("tok-ink"), name: "ink", kind: { kind: "color" }, value: { r: 111, g: 22, b: 33, a: 255 }, alias: null },
      ],
      token_collections: [{ id: parseId("coll-1"), name: "Collection", description: "A description" }],
    });
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expect(result.left.map((entry) => entry.id)).toEqual(["secret"]);
    expectPublicValid(result);
    // A variable itself is not private: the tokens and their collection stay as they are.
    expect(result.document.tokens.map((token) => token.id.value)).toEqual(["tok-show", "tok-ink"]);
    expect(result.document.token_collections).toEqual([{ id: parseId("coll-1"), name: "Collection", description: "A description" }]);
  });

  it("drops 0.3.1 overrides, whitelist entries, properties and variants that name a private layer", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-secret")] }),
      text("card-title", "card-root", "Title"),
      text("card-secret", "card-root", "SECRET card secret", { semantic_role: "private" }),
    ], {
      overrides_whitelist: ["card-secret.token_bindings.opacity", "card-secret.token_bindings", "card-secret.surface.fills", "card-title.text.characters"],
      properties: [
        { name: "secretOpacity", type: "text", default: "0.5", target: "card-secret.token_bindings.opacity" },
        { name: "secretLabel", type: "text", default: "SECRET default", target: "card-secret.text.characters" },
        { name: "title", type: "text", default: "Title", target: "card-title.text.characters" },
      ],
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [
        { combination: { tone: "a" }, properties: {} },
        { combination: { tone: "b" }, properties: { "card-secret.token_bindings.shadow": { token_id: "tok-lift" }, "card-secret.surface": "SECRET variant", "card-secret.text.characters": "SECRET variant" } },
      ],
    });
    const document = doc([
      page("page-1", "Home", [
        instance("use-1", "comp-card", null, {
          overrides: {
            "card-secret.token_bindings.opacity": { token_id: "tok-opacity" },
            "card-secret.token_bindings": { shadow: { token_id: "tok-lift" } },
            "card-secret.text.characters": "SECRET override",
            "card-secret.surface.fills": "SECRET surface override",
            secretOpacity: 0.1,
            secretLabel: "SECRET via property",
            title: "Kept",
          },
        }),
      ]),
    ], [comp]);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    const kept = result.document.components.find((c) => c.id.value === "comp-card")!;
    expect(kept.overrides_whitelist).toEqual(["card-title.text.characters"]);
    expect(kept.properties!.map((p) => p.name)).toEqual(["title"]);
    expect(kept.variants![1]!.properties).toEqual({});
    expect(result.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "use-1")!.overrides).toEqual({ title: "Kept" });
  });

  it("drops nested overrides that run through an instance to a private layer's 0.3.1 bindings", () => {
    const inner = component("comp-inner", "Inner", "inner-root", [
      layer("inner-root", "frame", null, { children: [parseId("inner-secret")] }),
      text("inner-secret", "inner-root", "SECRET inner", { semantic_role: "private" }),
    ], { overrides_whitelist: ["inner-secret.token_bindings.shadow", "inner-secret.surface"] });
    const outer = component("comp-outer", "Outer", "outer-root", [
      layer("outer-root", "frame", null, { children: [parseId("inner-inst")] }),
      instance("inner-inst", "comp-inner", "outer-root"),
    ]);
    const document = doc([
      page("page-1", "Home", [
        instance("use", "comp-outer", null, {
          overrides: {
            "inner-inst/inner-secret.token_bindings.shadow": { token_id: "tok-lift" },
            "inner-inst/inner-secret.surface": "SECRET nested surface",
            "inner-inst/inner-secret.text.characters": "SECRET nested override",
          },
        }),
      ]),
    ], [outer, inner]);
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({});
  });

  it("leaves out a private layer that names a style and a mode, and keeps the style itself", () => {
    const document = doc([
      page("page-1", "Home", [
        text("public", null, "Hello", { style: "style-1", modes: { brand: "south" } }),
        text("secret", null, "SECRET032 styled", {
          name: "SECRET032 frame",
          semantic_role: "private",
          style: "style-1",
          effect_style: "effect-1",
          modes: { brand: "north" },
        }),
      ], { modes: { brand: "south" } } as Partial<Page>),
    ], [], {
      token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }],
      styles: [
        { id: parseId("style-1"), name: "Card", kind: "appearance", fills: [{ id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "f".repeat(64), status: "ok" } }] },
        { id: parseId("effect-1"), name: "Lift", kind: "effects", shadows: [{ id: "shadow-1", visible: true, kind: "outer", offset_x: 1, offset_y: 2, blur: 3, spread: 0, color: { r: 0, g: 0, b: 0, a: 255 } }] },
      ],
    });
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expect(result.left.map((entry) => entry.id)).toEqual(["secret"]);
    expectPublicValid(result);
    // A saved style is not private, like a variable: both styles stay, with their fills.
    expect(result.document.styles!.map((style) => style.id.value)).toEqual(["style-1", "effect-1"]);
    expect(result.document.styles![0]!.fills![0]!.paint).toMatchObject({ kind: "image", asset_ref: "f".repeat(64) });
    expect(result.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "public")!.modes).toEqual({ brand: "south" });
    expect(result.document.manifest.pages[0]!.modes).toEqual({ brand: "south" });
  });

  it("drops style overrides, whitelist entries, properties and variants that name a private layer", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-secret")] }),
      text("card-title", "card-root", "Title"),
      text("card-secret", "card-root", "SECRET032 card secret", { semantic_role: "private" }),
    ], {
      overrides_whitelist: ["card-secret.style", "card-secret.effect_style", "card-title.text.characters"],
      properties: [
        { name: "secretStyle", type: "text", default: "style-1", target: "card-secret.style" },
        { name: "title", type: "text", default: "Title", target: "card-title.text.characters" },
      ],
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [
        { combination: { tone: "a" }, properties: {} },
        { combination: { tone: "b" }, properties: { "card-secret.style": "style-1", "card-secret.text.characters": "SECRET032 variant" } },
      ],
    });
    const document = doc([
      page("page-1", "Home", [
        instance("use-1", "comp-card", null, {
          overrides: { "card-secret.style": "style-1", "card-secret.effect_style": "effect-1", secretStyle: "style-1", title: "Kept" },
        }),
      ]),
    ], [comp], { styles: [{ id: parseId("style-1"), name: "Card", kind: "appearance" }] });
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    const kept = result.document.components.find((c) => c.id.value === "comp-card")!;
    expect(kept.overrides_whitelist).toEqual(["card-title.text.characters"]);
    expect(kept.properties!.map((p) => p.name)).toEqual(["title"]);
    expect(kept.variants![1]!.properties).toEqual({});
    expect(result.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "use-1")!.overrides).toEqual({ title: "Kept" });
    expect(result.document.styles).toEqual([{ id: parseId("style-1"), name: "Card", kind: "appearance" }]);
  });

  it("keeps a variant choice by variable on an instance, with the variant that sets a private layer cleaned", () => {
    const comp = component("comp-card", "Card", "card-root", [
      layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-secret")] }),
      text("card-title", "card-root", "Title"),
      text("card-secret", "card-root", "SECRET032 card secret", { semantic_role: "private" }),
    ], {
      variant_axes: [{ name: "tone", values: ["a", "b"], default_value: "a" }],
      variants: [
        { combination: { tone: "a" }, properties: {} },
        { combination: { tone: "b" }, properties: { "card-secret.text.characters": "SECRET032 variant", "card-title.text.characters": "Alt title" } },
      ],
    });
    const document = doc([
      page("page-1", "Home", [
        instance("use-1", "comp-card", null, { variant_tokens: { tone: "tok-tone" } }),
      ]),
    ], [comp], { tokens: [{ id: parseId("tok-tone"), name: "tone", kind: { kind: "text" }, value: "b", alias: null }] });
    const result = withoutPrivateLayers(document);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
    expect(result.document.manifest.pages[0]!.nodes[0]!.variant_tokens).toEqual({ tone: "tok-tone" });
    expect(result.document.components[0]!.variants![1]!.properties).toEqual({ "card-title.text.characters": "Alt title" });
  });

  describe("component properties of 0.3.3", () => {
    /** A card with a badge that a property swaps; "comp-secret" is private from its root down. */
    const library = (): Component[] => [
      component("comp-card", "Card", "card-root", [
        layer("card-root", "frame", null, { children: [parseId("card-title"), parseId("card-badge"), parseId("card-note")] }),
        text("card-title", "card-root", "Title"),
        instance("card-badge", "comp-badge", "card-root"),
        text("card-note", "card-root", "SECRET note", { semantic_role: "private" }),
      ], {
        properties: [
          { id: "mark", name: "Mark", type: "instance", default: "comp-badge", targets: ["card-badge.component"], preferred: ["comp-badge", "comp-secret"] },
          { id: "words", name: "Words", type: "text", default: "Title", targets: ["card-title.text.characters", "card-note.text.characters"] },
          { id: "note", name: "Note", type: "text", default: "SECRET default", targets: ["card-note.text.characters"] },
        ],
        nested_properties: ["card-badge"],
      }),
      component("comp-badge", "Badge", "badge-root", [
        layer("badge-root", "frame", null, { children: [parseId("badge-text")] }),
        text("badge-text", "badge-root", "New"),
      ], { properties: [{ id: "badge-words", name: "Badge", type: "text", default: "New", targets: ["badge-text.text.characters"] }] }),
      component("comp-secret", "SECRET component", "secret-root", [
        layer("secret-root", "frame", null, { semantic_role: "private", children: [parseId("secret-text")] }),
        text("secret-text", "secret-root", "SECRET inside"),
      ], { properties: [{ id: "secret-words", name: "SECRET words", type: "text", default: "SECRET", targets: ["secret-text.text.characters"] }] }),
    ];
    const used = (overrides: Record<string, unknown>) =>
      withoutPrivateLayers(doc([page("page-1", "Home", [instance("use", "comp-card", null, { overrides })])], library()));

    it("puts nothing in the place of a private component that an instance swapped in", () => {
      const result = used({ mark: "comp-secret", "card-badge/secret-words": "SECRET typed", words: "Shown" });
      expect(JSON.stringify(result.document)).not.toContain("SECRET");
      expect(JSON.stringify(result.document)).not.toContain("comp-secret");
      const { overrides } = result.document.manifest.pages[0]!.nodes[0]!;
      expect(overrides).toEqual({ mark: "left-out", words: "Shown" });
      const stand = result.document.components.find((item) => item.id.value === "left-out")!;
      expect(stand.nodes).toHaveLength(1);
      expect(stand.nodes[0]).toMatchObject({ visible: false, geometry: { width: 0, height: 0 } });
      expectPublicValid(result);
    });

    it("drops the words that rest for a private component that is not chosen now", () => {
      const result = used({ "card-badge/secret-words": "SECRET resting", "card-badge/badge-words": "Sale" });
      expect(JSON.stringify(result.document)).not.toContain("SECRET");
      expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({ "card-badge/badge-words": "Sale" });
      expect(result.document.components.map((item) => item.id.value)).toEqual(["comp-card", "comp-badge"]);
      expectPublicValid(result);
    });

    it("keeps a property for the layers that stay and drops one that has none left", () => {
      const result = used({ words: "Shown", note: "SECRET value" });
      const card = result.document.components[0]!;
      expect(card.properties).toEqual([
        { id: "mark", name: "Mark", type: "instance", default: "comp-badge", targets: ["card-badge.component"], preferred: ["comp-badge"] },
        { id: "words", name: "Words", type: "text", default: "Title", targets: ["card-title.text.characters"] },
      ]);
      expect(card.nested_properties).toEqual(["card-badge"]);
      expect(result.document.manifest.pages[0]!.nodes[0]!.overrides).toEqual({ words: "Shown" });
      expectPublicValid(result);
    });
  });

  it("handles 5,000 layers and 300 instances under a second", () => {
    const comp = component("comp-small", "Small", "small-root", [
      layer("small-root", "frame", null, { children: [parseId("small-part")] }),
      layer("small-part", "rect", "small-root"),
    ]);
    const nodes: Node[] = [];
    for (let i = 0; i < 5000; i += 1) nodes.push(layer(`n-${i}`, "rect"));
    for (let i = 0; i < 300; i += 1) nodes.push(instance(`use-${i}`, "comp-small"));
    nodes.push(text("secret", null, "SECRET slow", { semantic_role: "private" }));
    const document = doc([page("page-1", "Home", nodes)], [comp]);
    const start = performance.now();
    const result = withoutPrivateLayers(document);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(JSON.stringify(result.document)).not.toContain("SECRET");
    expectPublicValid(result);
  });
});

describe("the value of a text variable that only a left-out layer writes", () => {
  const token = (id: string, value: string, extra: object = {}) => ({ id: parseId(id), name: id, kind: { kind: "text" }, value, alias: null, ...extra });
  const bound = (id: string, variable: string, extra: Partial<Node> = {}): Node => text(id, "root", "x", { token_bindings: { characters: parseId(variable) }, ...extra });
  const reduced = (nodes: Node[], tokens: unknown[]) => {
    const root = layer("root", "frame", null, { children: nodes.map((node) => node.id) });
    const document = {
      manifest: {
        format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
        pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...nodes], ordered_root_ids: [root.id] }], active_branch: null, revision: 1,
      },
      tokens, components: [],
    } as unknown as Document;
    return Object.fromEntries(withoutPrivateLayers(document).document.tokens.map((item) => [item.id.value, item]));
  };

  it("is emptied, also behind an alias and in its other modes", () => {
    const tokens = reduced(
      [bound("secret", "asked", { semantic_role: "private" })],
      [token("asked", "", { alias: parseId("base") }), token("base", "the figures", { modes: { dark: "the figures at night" }, mode_values: { other: { value: "other figures" } } })],
    );
    expect([tokens.base!.value, tokens.base!.modes, tokens.base!.mode_values]).toEqual(["", { dark: "" }, { other: { value: "" } }]);
  });

  it("is emptied behind a theme or a theme of a mode too, and stays where a layer that goes out reaches it so", () => {
    const night = { modes: { dark: { alias: "base" } } };
    const asked = [token("asked", "by day", night), token("base", "the figures")];
    expect(reduced([bound("secret", "asked", { semantic_role: "private" })], asked).base!.value).toBe("");
    const ofMode = [token("asked", "by day", { mode_values: { other: { value: "x", ...night } } }), token("base", "the figures")];
    expect(reduced([bound("secret", "asked", { semantic_role: "private" })], ofMode).base!.value).toBe("");
    const shown = reduced([bound("secret", "base", { semantic_role: "private" }), bound("shown", "asked")], asked);
    expect(shown.base!.value).toBe("the figures");
  });

  it("stays where a layer that goes out writes it too, and where no layer does", () => {
    const tokens = reduced(
      [bound("secret", "shared", { semantic_role: "private" }), bound("shown", "shared")],
      [token("shared", "for everyone"), token("unused", "kept for later")],
    );
    expect([tokens.shared!.value, tokens.unused!.value]).toEqual(["for everyone", "kept for later"]);
  });
});
