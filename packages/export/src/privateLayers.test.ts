import { describe, expect, it } from "vitest";
import kindsRaw from "../../core/src/__fixtures__/v41-kinds/kinds.json?raw";
import { parseDocumentJson, PINNED_FONT_ID, parseId, withoutPrivateLayers, type Component, type Document, type Node, type Page, type Token } from "@layouthero/core";
import {
  assetsLeftOut,
  exportFittedWebsite,
  exportHtml,
  exportNodeCss,
  exportReact,
  exportReactProject,
  exportTailwind,
} from "./index";

function layer(id: string, kind: Node["kind"] = "frame", parent: string | null = null, extra: Partial<Node> = {}): Node {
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

const text = (id: string, parent: string | null, characters: string, extra: Partial<Node> = {}): Node =>
  layer(id, "text", parent, { text: { characters, font_size: 14, font_id: PINNED_FONT_ID }, ...extra });

function page(id: string, name: string, nodes: Node[]): Page {
  return { id: parseId(id), name, nodes, ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id) };
}

function secretDocument(): Document {
  const secretComponent: Component = {
    id: parseId("comp-secret"),
    name: "SECRET component",
    root_node_id: parseId("comp-secret-root"),
    nodes: [
      layer("comp-secret-root", "frame", null, { children: [parseId("comp-secret-text")] }),
      text("comp-secret-text", "comp-secret-root", "SECRET component text"),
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
        page("page-1", "Home", [
          layer("home-desktop", "frame", null, { name: "Home / Desktop", geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 }, children: [parseId("public-text")] }),
          text("public-text", "home-desktop", "Hello"),
          layer("home-mobile", "frame", null, { name: "Home / Mobile", geometry: { x: 0, y: 0, width: 390, height: 844, rotation: 0 } }),
          layer("secret-frame", "frame", null, {
            name: "SECRET private frame",
            semantic_role: "private",
            children: [parseId("secret-text"), parseId("secret-image"), parseId("secret-icon"), parseId("use-secret")],
          }),
          text("secret-text", "secret-frame", "SECRET secret text", {
            text: {
              characters: "SECRET secret text",
              font_size: 14,
              font_id: PINNED_FONT_ID,
              runs: [{ start: 0, end: 6, link: "https://SECRET.example.test" }],
            },
          }),
          layer("secret-image", "image", "secret-frame", {
            name: "SECRET alt text",
            asset_ref: "a".repeat(64),
          }),
          layer("secret-icon", "rect", "secret-frame", {
            icon: { set: "set", name: "SECRET icon", version: "1", license: "MIT", label: "SECRET icon label" },
          }),
          layer("use-secret", "instance", "secret-frame", {
            component_ref: parseId("comp-secret"),
            overrides: { "comp-secret-text.text.characters": "SECRET override text" },
          }),
          layer("home-secret", "frame", null, { name: "Home / SECRET" }),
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
    const document = secretDocument();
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

  it("name the private layers like any other when they are included on purpose", () => {
    const document = secretDocument();
    const page = document.manifest.pages[0]!;
    page.nodes.find((node) => node.id.value === "secret-frame")!.children.push(parseId("secret-button"));
    page.nodes.push(layer("secret-button", "rect", "secret-frame", { name: "Approve the offer", semantic_role: "button" }));
    const written = [
      exportHtml(document, { format: "html", width: 1440 }),
      exportReact(document, { format: "react", width: 1440 }),
      exportTailwind(document, { width: 1440 }),
    ].map((result) => result.files.map((file) => file.content).join("\n"));
    for (const code of written) expect(code).toContain("Approve the offer");
  });
});

describe("the name of a button or a link", () => {
  const withButtons = (): Document => {
    const document = secretDocument();
    const page = document.manifest.pages[0]!;
    page.nodes = page.nodes.filter((node) => node.id.value === "home-desktop" || node.id.value === "public-text");
    page.ordered_root_ids = [parseId("home-desktop")];
    page.nodes[0]!.children.push(...["silent", "worded", "hollow", "photo", "framed"].map(parseId));
    page.nodes.push(
      layer("silent", "rect", "home-desktop", { name: "Close the window", semantic_role: "button" }),
      layer("worded", "frame", "home-desktop", { name: "Primary button", semantic_role: "button", children: [parseId("words")] }),
      text("words", "worded", "Buy now"),
      layer("hollow", "frame", "home-desktop", { name: "Open the menu", semantic_role: "button", children: [parseId("bar")] }),
      layer("bar", "rect", "hollow", { name: "Bar" }),
      // A picture is written without a text of its own, so it does not name what holds it.
      layer("photo", "image", "home-desktop", { name: "Open the gallery", semantic_role: "link" }),
      layer("framed", "frame", "home-desktop", { name: "See the offer", semantic_role: "link", children: [parseId("inner")] }),
      layer("inner", "image", "framed", { name: "Inner" }),
    );
    return document;
  };

  it("is its layer name only when nothing in it can be read out", () => {
    const document = withButtons();
    for (const result of [exportHtml(document, { format: "html", width: 1440 }), exportReact(document, { format: "react", width: 1440 }), exportTailwind(document, { width: 1440 })]) {
      const code = result.files.map((file) => file.content).join("\n");
      const labels = [...code.matchAll(/aria-label["']?\s*[:=]\s*"([^"]+)"/g)].map((match) => match[1]);
      expect(labels.sort()).toEqual(["Close the window", "Open the gallery", "Open the menu", "See the offer"]);
      expect(code).toContain("Buy now");
    }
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
          page("page-1", "Home", [
            text("public", null, "Hello public"),
            text("secret", null, "SECRET031 page text", {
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
