import { describe, expect, it } from "vitest";
import { bundledFace, parseId, projectFaceId, type BundledFace, type Document, type Node, type ProjectFont } from "@layouthero/core";
import { exportFittedWebsite } from "./byWidth";
import { exportFaces, exportProjectFonts, fontNotice } from "./fontFaces";
import { exportHtml, exportReact } from "./html";
import { exportReactProject } from "./reactProject";
import { exportTailwind } from "./tailwind";

const text = (id: string, characters: string, font_id?: string): Node =>
  ({
    id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 300, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, surface: null,
    text: { characters, typography_token: null, font_size: 16, ...(font_id ? { font_id } : {}) },
  }) as unknown as Node;
const documentOf = (...pages: Node[][]): Document =>
  ({
    manifest: {
      format_version: 1, document_id: parseId("doc-f"), project_id: parseId("proj-f"), title: "Fonts", created_at: "2026-12-23T00:00:00Z", updated_at: "2026-12-23T00:00:00Z",
      pages: pages.map((nodes, index) => ({ id: parseId(`p${index}`), name: `Page ${index + 1}`, nodes, ordered_root_ids: nodes.map((node) => node.id) })),
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  }) as unknown as Document;

const [REGULAR, BOLD, HEBREW, ARABIC] = ["inter-regular-4.0", "inter-bold-4.0", "noto-sans-hebrew-3.001", "amiri-regular-1.001"].map((id) => bundledFace(id)!) as [BundledFace, BundledFace, BundledFace, BundledFace];
const rules = (css: string) => [...css.matchAll(/@font-face \{ font-family: "([^"]+)"; font-weight: (\d+);[^}]*url\("([^"]+)"\)/g)].map((match) => match.slice(1).join(" "));
const content = (files: ReadonlyArray<{ path: string; content: string }>, name: string) => files.find((file) => file.path === name)!.content;

describe("the fonts of an export", () => {
  it("are the faces its texts are drawn with, and those that have the letters the main one lacks", () => {
    expect(exportFaces(documentOf([text("a", "Kawa"), text("b", "Ciasto", "inter-bold-4.0")]))).toEqual([REGULAR, BOLD]);
    expect(exportFaces(documentOf([text("a", "Kawa שלום")], [text("b", "مرحبا")]))).toEqual([REGULAR, HEBREW, ARABIC]);
    expect(exportFaces(documentOf([]))).toEqual([]);
  });

  it("a page loads the files of its own texts, and nothing says that a font is missing", () => {
    const source = documentOf([text("a", "Kawa")], [text("b", "Ciasto", "inter-bold-4.0")]);
    const { files, diagnostics } = exportHtml(source, { format: "html", fonts: exportFaces(source) });
    expect(rules(content(files, "index.css"))).toEqual(["Inter 400 fonts/Inter-Regular.ttf"]);
    expect(rules(content(files, "page-2.css"))).toEqual(["Inter 700 fonts/Inter-Bold.ttf"]);
    expect(rules(content(files, "page-2.html"))).toEqual(["Inter 700 fonts/Inter-Bold.ttf"]);
    expect(diagnostics.map((item) => item.ruleId)).toEqual(["FONT_EMBEDDED"]);
  });

  // A browser picks the optical size of a variable file by the size of the text; the engine draws the default one.
  // A file can have that axis and no weight axis, so it cannot be told from the list of fonts: every project font says it.
  it("keeps the browser to the shapes of a project font that the engine draws", () => {
    const own = (sha256: string, over: Partial<ProjectFont> = {}): ProjectFont => ({ sha256, family: `Own ${sha256[0]}`, name: "own.ttf", weight: 400, license: "OFL", source: { kind: "file" }, ...over });
    const fonts = [own("a".repeat(64), { weight_range: [100, 900] }), own("b".repeat(64))];
    const source = { ...documentOf([text("v", "Kawa", projectFaceId(fonts[0]!.sha256, 700)), text("s", "Kawa", projectFaceId(fonts[1]!.sha256, 400)), text("i", "Kawa")]), fonts };
    const css = content(exportHtml(source, { format: "html", projectFonts: fonts }).files, "index.css");
    // Not the layer in the bundled face.
    expect(css.match(/font-optical-sizing: none;/g)).toHaveLength(2);
    expect(css).toMatch(/font-family: "Own a"[^}]*font-optical-sizing: none;/);
    expect(css).toMatch(/font-family: "Own b"[^}]*font-optical-sizing: none;/);
  });

  it("every other form of the export loads them too", () => {
    const source = documentOf([text("a", "Kawa")]);
    const fonts = exportFaces(source);
    const wanted = ["Inter 400 fonts/Inter-Regular.ttf"];
    expect(rules(content(exportReactProject(source, { fonts }).files, "src/styles.css"))).toEqual(wanted);
    const [component, sheet] = exportReact(source, { format: "react", fonts }).files;
    expect(rules(sheet!.content)).toEqual(wanted);
    expect(component!.content).toContain(`import "./${sheet!.path}";`);
    const tailwind = exportTailwind(source, { fonts }).files;
    expect(rules(content(tailwind, "tailwind.css"))).toEqual(wanted);
    expect(content(tailwind, "README.md")).toContain("the fonts are in `fonts/`");
    const screens = documentOf([text("a", "Kawa"), text("b", "Kawa")]);
    screens.manifest.pages[0]!.nodes.forEach((node, index) => Object.assign(node, { kind: "frame", text: null, name: `Home / ${index ? "Phone" : "Desktop"}`, geometry: { ...node.geometry, width: index ? 390 : 1440 } }));
    const inside = { ...text("c", "Kawa"), parent_id: parseId("a") };
    screens.manifest.pages[0]!.nodes[0]!.children.push(inside.id);
    screens.manifest.pages[0]!.nodes.push(inside);
    expect(rules(content(exportFittedWebsite(screens, { format: "html", fonts })!.files, "index.css"))).toEqual(wanted);
  });

  it("without the files the page names the font, and a finding says so", () => {
    const source = documentOf([text("a", "Kawa")]);
    const { files, diagnostics } = exportHtml(source, { format: "html" });
    expect(files.map((file) => file.content).join()).not.toContain("@font-face");
    expect(diagnostics.map((item) => item.ruleId)).toEqual(["FONT_NOT_EMBEDDED"]);
    // A font the engine does not have stays a missing one, also beside those that travel.
    const styled = documentOf([{ ...text("a", "Kawa"), token_bindings: { typography: parseId("t") } } as unknown as Node]);
    styled.tokens = [{ id: parseId("t"), name: "Body", kind: { kind: "typography" }, alias: null, value: { font_family: "Georgia", font_size: 16, line_height: 20, font_weight: 400 } }] as unknown as Document["tokens"];
    expect(exportHtml(styled, { format: "html", fonts: [REGULAR] }).diagnostics.map((item) => item.ruleId)).toEqual(["FONT_NOT_EMBEDDED"]);
  });
});

describe("the fonts of a project in an export", () => {
  const box: ProjectFont = { sha256: "ab".repeat(32), family: "Box Sans", name: "box.ttf", weight: 400, license: "Bought from Box Type", source: { kind: "file" } };
  const source = { ...documentOf([text("a", "Kawa", projectFaceId(box.sha256, 400))]), fonts: [box] };
  const file = "fonts/project-abababababababab.ttf";

  it.each(["typography", "font_family"])("travels when only the %s of a mode names it and a layer stands in that mode", (kind) => {
    const theme = parseId("theme");
    const value = (family: string) => (kind === "typography" ? { font_family: family, font_size: 16, line_height: 20, font_weight: 400 } : family);
    const layer = { ...text("a", "Kawa"), modes: { theme: "night" }, token_bindings: { [kind]: parseId("t") } } as unknown as Node;
    const styled = { ...documentOf([layer]), fonts: [box] };
    styled.token_collections = [{ id: theme, name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }];
    styled.tokens = [{ id: parseId("t"), name: "Face", kind: { kind }, alias: null, value: value("Inter"), collection: theme, mode_values: { night: { value: value("Box Sans") } } }] as unknown as Document["tokens"];
    expect(exportProjectFonts(styled)).toEqual([box]);
  });

  it("travel with the page, with Inter behind them for letters the file lacks", () => {
    expect(exportProjectFonts(source)).toEqual([box]);
    expect(exportFaces(source)).toEqual([REGULAR]);
    const { files, diagnostics } = exportHtml(source, { format: "html", fonts: exportFaces(source), projectFonts: [box] });
    const css = files.find((entry) => entry.path.endsWith(".css"))!.content;
    expect(rules(css)).toEqual(["Inter 400 fonts/Inter-Regular.ttf", `Box Sans 400 ${file}`]);
    expect(css).toContain('"Box Sans"');
    expect(diagnostics.map((item) => item.ruleId)).toEqual(["FONT_EMBEDDED"]);
  });

  it("are reported as missing when the caller does not have the file", () => {
    const { diagnostics } = exportHtml(source, { format: "html", fonts: exportFaces(source) });
    expect(diagnostics.map((item) => item.ruleId)).toEqual(["FONT_NOT_EMBEDDED"]);
  });

  it("carry the stated licence, or say that none was stated", () => {
    expect(fontNotice([], [box])).toContain("project-abababababababab.ttf (Box Sans, file box.ttf): license Bought from Box Type");
    expect(fontNotice([], [{ ...box, license: "not stated" }])).toContain("license not stated");
  });
});
