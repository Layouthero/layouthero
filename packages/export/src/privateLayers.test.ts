import { describe, expect, it } from "vitest";
import kindsRaw from "../../core/src/__fixtures__/v41-kinds/kinds.json?raw";
import { assetsLeftOut, exportFittedWebsite, exportNodeCss } from "./index";
import { parseDocumentJson, PINNED_FONT_ID, parseId, withoutPrivateLayers, type Document, type Node, type Page, type Token } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind } from "./index";

type Spec = Partial<Omit<Node, "id" | "children">> & { id: string; in?: Spec[] };

function layer(spec: Spec, parent: string | null): Node[] {
  const { id, in: inside = [], ...over } = spec;
  const node = {
    id: parseId(id), kind: "frame", name: `SECRET ${id}`, parent_id: parent ? parseId(parent) : null,
    children: inside.map((child) => parseId(child.id)), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
  return [node, ...inside.flatMap((child) => layer(child, id))];
}

type Component = Document["components"][number];
const component = (id: string, root: Spec): Component =>
  ({ id: parseId(id), name: id, root_node_id: parseId(root.id), nodes: layer(root, null), overrides_whitelist: [] }) as unknown as Component;

function documentOf(roots: Spec[], components: Component[] = [], token_collections: unknown[] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: roots.map((root) => parseId(root.id)), nodes: roots.flatMap((root) => layer(root, null)) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components, token_collections,
  } as unknown as Document;
}

const box = (id: string, over: Omit<Spec, "id" | "in">, ...inside: Spec[]): Spec => ({ id, ...over, in: inside });
const curve = { id: "c1", p0: { x: 3, y: 3 }, p1: { x: 21, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 } };
const icon = (id: string, label: string, over: Omit<Spec, "id" | "in" | "kind"> = {}): Spec => ({
  id, kind: "rect", icon: { set: "lucide", name: "search", version: "1", license: "ISC", label },
  surface: { curves: [curve], drawing_box: { width: 24, height: 24, line_width: 2 } } as Node["surface"], ...over,
});

const options = { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true } as const;
/** Every file of every package, as one text. */
const everything = (document: Document): string =>
  [
    ...exportHtml(document, { ...options, format: "html" }).files,
    ...exportReact(document, { ...options, format: "react" }).files,
    ...exportReactProject(document, {}).files,
    ...exportTailwind(document, {}).files,
  ].map((file) => `${file.path}\n${file.content}`).join("\n");

const words = (id: string, characters: string): Spec => ({ id, kind: "text", text: { characters, font_size: 16, font_id: "inter-regular-4.0" }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } });
const names = (files: readonly { content: string }[]) =>
  files.flatMap((file) => [...file.content.matchAll(/aria-label"?[=:] ?"([^"]*)"/g)].map((found) => found[1]!)).sort();
const namesIn = (document: Document) => [
  names(exportHtml(document, { ...options, format: "html" }).files),
  names(exportReact(document, { ...options, format: "react" }).files),
];

describe("what a private layer is called", () => {
  const document = documentOf(
    [
      icon("own", "SECRET plan", { semantic_role: "private" }),
      box("vault", { semantic_role: "confidential", modes: { brand: "south" } }, icon("in", "SECRET inside"), box("press", { semantic_role: "button" })),
      { id: "use", kind: "instance", component_ref: parseId("closed") },
      { id: "marked", kind: "instance", component_ref: parseId("open"), semantic_role: "private" },
      icon("public", "Search the shop"),
    ],
    [component("closed", box("closed-root", { semantic_role: "private" }, icon("closed-art", "SECRET drawn"))), component("open", icon("open-root", "SECRET marked"))],
    [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }],
  );

  it("is in no package when it is left out", () => {
    const written = everything(withoutPrivateLayers(document).document);
    expect(written).not.toMatch(/SECRET (plan|inside|drawn|marked|press)/);
    expect(written).toContain('aria-label="Search the shop"');
  });

  it("is what any other layer would be called when it is included on purpose", () => {
    const all = ["SECRET drawn", "SECRET inside", "SECRET marked", "SECRET plan", "SECRET press", "Search the shop"];
    expect(namesIn(document)).toEqual([all, all]);
    for (const label of all) expect(everything(document)).toContain(label);
  });
});

describe("the name of a button or a link", () => {
  it("is its layer name only when nothing in it can be read out", () => {
    const document = documentOf([
      box("silent", { semantic_role: "button", name: "Close the window" }),
      box("worded", { semantic_role: "button", name: "Primary button" }, words("inside", "Buy now")),
      box("drawn", { semantic_role: "link", name: "Link layer" }, icon("home", "Home page")),
      box("hollow", { semantic_role: "button", name: "Open the menu" }, box("bar", {})),
      // A picture is written without a text of its own, so it does not name what holds it.
      box("photo", { kind: "image", semantic_role: "link", name: "Open the gallery" }),
      box("framed", { semantic_role: "link", name: "See the offer" }, box("inner", { kind: "image" })),
    ]);
    const expected = ["Close the window", "Home page", "Open the gallery", "Open the menu", "See the offer"];
    expect(namesIn(document)).toEqual([expected, expected]);
    expect(everything(document)).toContain("Buy now");
  });
});

function layer31(id: string, kind: Node["kind"] = "frame", parent: string | null = null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind,
    name: extra.name ?? id,
    parent_id: parent ? parseId(parent) : null,
    children: extra.children ?? [],
    visible: true,
    locked: false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: extra.asset_ref ?? null,
    component_ref: extra.component_ref ?? null,
    overrides: extra.overrides ?? {},
    semantic_role: extra.semantic_role ?? null,
    ...(extra.text !== undefined ? { text: extra.text } : {}),
    ...(extra.icon !== undefined ? { icon: extra.icon } : {}),
    ...(extra.surface !== undefined ? { surface: extra.surface } : {}),
    ...(extra.token_bindings !== undefined ? { token_bindings: extra.token_bindings } : {}),
    ...(extra.fill_color_opacity !== undefined ? { fill_color_opacity: extra.fill_color_opacity } : {}),
  };
}

const text31 = (id: string, parent: string | null, characters: string, extra: Partial<Node> = {}): Node =>
  layer31(id, "text", parent, { text: { characters, font_size: 14, font_id: PINNED_FONT_ID }, ...extra });

function page31(id: string, name: string, nodes: Node[], extra: Partial<Page> = {}): Page {
  return {
    id: parseId(id),
    name,
    nodes,
    ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id),
    ...(extra.modes !== undefined ? { modes: extra.modes } : {}),
  };
}

function secret031Document(): Document {
  const secretComponent: Component = {
    id: parseId("comp-secret"),
    name: "SECRET component",
    root_node_id: parseId("comp-secret-root"),
    nodes: [
      layer31("comp-secret-root", "frame", null, { children: [parseId("comp-secret-text")] }),
      text31("comp-secret-text", "comp-secret-root", "SECRET component text"),
    ],
    overrides_whitelist: ["comp-secret-text.text.characters"],
  };
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-secret"),
      project_id: parseId("proj-secret"),
      title: "Secret test",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        page31("page-1", "Home", [
          layer31("home-desktop", "frame", null, { name: "Home / Desktop", geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 }, children: [parseId("public-text")] }),
          text31("public-text", "home-desktop", "Hello"),
          layer31("home-mobile", "frame", null, { name: "Home / Mobile", geometry: { x: 0, y: 0, width: 390, height: 844, rotation: 0 } }),
          layer31("secret-frame", "frame", null, {
            name: "SECRET private frame",
            semantic_role: "private",
            children: [parseId("secret-text"), parseId("secret-image"), parseId("secret-icon"), parseId("use-secret")],
          }),
          text31("secret-text", "secret-frame", "SECRET secret text", {
            text: {
              characters: "SECRET secret text",
              font_size: 14,
              font_id: PINNED_FONT_ID,
              runs: [{ start: 0, end: 6, link: "https://SECRET.example.test" }],
            },
          }),
          layer31("secret-image", "image", "secret-frame", {
            name: "SECRET alt text",
            asset_ref: "a".repeat(64),
          }),
          layer31("secret-icon", "rect", "secret-frame", {
            icon: { set: "set", name: "SECRET icon", version: "1", license: "MIT", label: "SECRET icon label" },
          }),
          layer31("use-secret", "instance", "secret-frame", {
            component_ref: parseId("comp-secret"),
            overrides: { "comp-secret-text.text.characters": "SECRET override text" },
          }),
          layer31("home-secret", "frame", null, { name: "Home / SECRET" }),
        ]),
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [secretComponent],
  };
}


describe("exports of a document without private layers", () => {
  it("write no SECRET anywhere, in files, paths, diagnostics or provenance", () => {
    const document = secret031Document();
    // The fixture really leaks without the reduction.
    expect(exportHtml(document, { format: "html", width: 1440 }).files.map((f) => f.content).join("\n")).toContain("SECRET");
    const publicDocument = withoutPrivateLayers(document).document;

    const html = exportHtml(publicDocument, { format: "html", width: 1440 });
    const react = exportReact(publicDocument, { format: "react", width: 1440 });
    const reactProject = exportReactProject(publicDocument, { width: 1440 });
    const tailwind = exportTailwind(publicDocument, { width: 1440 });
    const fitted = exportFittedWebsite(publicDocument, { format: "html", width: 1440 });
    const nodeCss = exportNodeCss(publicDocument, { format: "html", width: 1440 });

    for (const result of [html, react, tailwind]) {
      expect(JSON.stringify(result.files)).not.toContain("SECRET");
      expect(JSON.stringify(result.diagnostics)).not.toContain("SECRET");
      expect(JSON.stringify(result.provenance)).not.toContain("SECRET");
    }
    expect(JSON.stringify(reactProject.files)).not.toContain("SECRET");
    expect(JSON.stringify(reactProject.diagnostics)).not.toContain("SECRET");
    expect(fitted).not.toBeNull();
    expect(JSON.stringify(fitted!.files)).not.toContain("SECRET");
    expect(JSON.stringify(fitted!.diagnostics)).not.toContain("SECRET");
    expect(JSON.stringify([...nodeCss.entries()])).not.toContain("SECRET");
  });
});

describe("exports of a reduced document with the 0.3.1 variable kinds", () => {
  const token = (id: string, kind: Token["kind"], value: unknown): Token => ({ id: parseId(id), name: id, kind, value, alias: null });

  function secret031Document(): Document {
    const surface = {
      fills: [
        { id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 9, g: 9, b: 9, a: 255 }, color_token: "ink", color_opacity: 0.5 } },
        { id: "fill-2", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "stop-1", offset: 0, color: { r: 1, g: 1, b: 1, a: 255 }, color_token: "ink" }] } } },
      ],
      strokes: [{ id: "stroke-1", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 2, g: 2, b: 2, a: 255 }, color_token: "ink", width_token: "thick" }],
      shadows: [{ id: "shadow-1", visible: true, kind: "outer" as const, offset_x: 1, offset_y: 2, blur: 3, spread: 0, color: { r: 3, g: 3, b: 3, a: 255 }, color_token: "ink" }],
    } as unknown as NonNullable<Node["surface"]>;
    return {
      manifest: {
        format_version: 1,
        document_id: parseId("doc-031"),
        project_id: parseId("proj-031"),
        title: "031 test",
        created_at: "2026-12-21T00:00:00Z",
        updated_at: "2026-12-21T00:00:00Z",
        pages: [
          page31("page-1", "Home", [
            text31("public", null, "Hello public"),
            text31("secret", null, "SECRET031 page text", {
              name: "SECRET031 frame",
              semantic_role: "confidential",
              visible: false,
              asset_ref: "s".repeat(64),
              token_bindings: {
                visible: parseId("show"),
                characters: parseId("words"),
                font_family: parseId("face"),
                font_weight: parseId("weight"),
                text_case: parseId("caps"),
                opacity: parseId("faded"),
                rotation: parseId("tilt"),
                shadow: parseId("lift"),
              },
              surface,
              fill_color_opacity: 0.25,
            }),
          ]),
        ],
        active_branch: null,
        revision: 3,
      },
      tokens: [
        token("show", { kind: "boolean" }, true),
        token("ink", { kind: "color" }, { r: 111, g: 22, b: 33, a: 255 }),
        token("thick", { kind: "number" }, 7),
        token("lift", { kind: "shadow" }, [{ kind: "outer", offset_x: 5, offset_y: 6, blur: 7, spread: 1, color: { r: 44, g: 55, b: 66, a: 255 } }]),
        token("face", { kind: "font_family" }, "Inter"),
        token("weight", { kind: "font_weight" }, 700),
        token("caps", { kind: "text_case" }, "upper"),
        token("faded", { kind: "number" }, 42),
        token("tilt", { kind: "number" }, 13),
        token("words", { kind: "text" }, "plain words"),
      ],
      components: [],
    };
  }

  it("writes no SECRET031 anywhere, while the variables stay as they are", () => {
    const document = secret031Document();
    const reduced = withoutPrivateLayers(document);
    expect(reduced.left.map((entry) => entry.id)).toEqual(["secret"]);
    expect(assetsLeftOut(document, reduced.document)).toEqual(new Set(["s".repeat(64)]));
    const html = exportHtml(reduced.document, { format: "html", width: 1440, includeTokens: true, includeComponents: true });
    const react = exportReact(reduced.document, { format: "react", width: 1440, includeTokens: true, includeComponents: true });
    const tailwind = exportTailwind(reduced.document, { width: 1440, includeTokens: true, includeComponents: true });
    const nodeCss = exportNodeCss(reduced.document, { format: "html", width: 1440 });
    for (const result of [html, react, tailwind]) {
      expect(JSON.stringify(result.files)).not.toContain("SECRET031");
      expect(JSON.stringify(result.diagnostics)).not.toContain("SECRET031");
      expect(JSON.stringify(result.provenance)).not.toContain("SECRET031");
    }
    expect(JSON.stringify([...nodeCss.entries()])).not.toContain("SECRET031");
    // A variable itself is not private: its value still stands in the sheet, even when only the left-out layer used it.
    expect(html.files.map((file) => file.content).join("\n")).toContain("--lh-token-ink: rgb(111,22,33);");
  });
});

describe("a project without private layers exports byte for byte as before", () => {
  it("leaves the v41-kinds fixture untouched and exports it deterministically", () => {
    const parsed = parseDocumentJson(kindsRaw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const document = parsed.value;
    const reduced = withoutPrivateLayers(document);
    expect(reduced.left).toEqual([]);
    expect(reduced.document).toBe(document);
    expect(assetsLeftOut(document, reduced.document)).toEqual(new Set());
    const first = exportHtml(document, { format: "html", width: 1440, includeTokens: true, includeComponents: true });
    const again = exportHtml(document, { format: "html", width: 1440, includeTokens: true, includeComponents: true });
    expect(again.files).toEqual(first.files);
    const text = first.files.map((file) => file.content).join("\n");
    expect(text).toContain("--lh-token-lift:");
    expect(text).toContain("--lh-token-face: \"Inter\"");
    expect(text).toContain("--lh-token-strong: 700;");
    expect(text).toContain("--lh-token-caps: uppercase;");
    expect(exportReact(document, { format: "react", width: 1440 }).files).toEqual(exportReact(document, { format: "react", width: 1440 }).files);
    expect(exportTailwind(document, { width: 1440 }).files).toEqual(exportTailwind(document, { width: 1440 }).files);
  });
});

describe("exports of a reduced document with saved styles and modes", () => {
  it("leaves out the private layer that names a style and a mode, and keeps the style", () => {
    const document: Document = {
      manifest: {
        format_version: 1,
        document_id: parseId("doc-032"),
        project_id: parseId("proj-032"),
        title: "032 test",
        created_at: "2026-12-21T00:00:00Z",
        updated_at: "2026-12-21T00:00:00Z",
        pages: [
          page31("page-1", "Home", [
            layer31("public", "frame", null, { style: "style-1", modes: { brand: "south" } }),
            layer31("secret", "frame", null, {
              name: "SECRET032 frame",
              semantic_role: "private",
              style: "style-1",
              effect_style: "effect-1",
              modes: { brand: "north" },
            }),
          ], { modes: { brand: "south" } }),
        ],
        active_branch: null,
        revision: 3,
      },
      tokens: [],
      components: [],
      token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }],
      styles: [
        { id: parseId("style-1"), name: "Card", kind: "appearance", fills: [{ id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 10, g: 20, b: 30, a: 255 } } }] },
        { id: parseId("effect-1"), name: "Lift", kind: "effects", shadows: [{ id: "shadow-1", visible: true, kind: "outer", offset_x: 1, offset_y: 2, blur: 3, spread: 0, color: { r: 0, g: 0, b: 0, a: 255 } }] },
      ],
    };
    const reduced = withoutPrivateLayers(document);
    expect(reduced.left.map((entry) => entry.id)).toEqual(["secret"]);
    expect(reduced.document.styles!.map((style) => style.id.value)).toEqual(["style-1", "effect-1"]);
    const html = exportHtml(reduced.document, { format: "html", width: 1440, includeTokens: true, includeComponents: true });
    const react = exportReact(reduced.document, { format: "react", width: 1440, includeTokens: true, includeComponents: true });
    const tailwind = exportTailwind(reduced.document, { width: 1440, includeTokens: true, includeComponents: true });
    for (const result of [html, react, tailwind]) {
      expect(JSON.stringify(result.files)).not.toContain("SECRET032");
      expect(JSON.stringify(result.diagnostics)).not.toContain("SECRET032");
      expect(JSON.stringify(result.provenance)).not.toContain("SECRET032");
    }
  });
});
