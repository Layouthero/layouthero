import { describe, expect, it } from "vitest";
import {
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseId,
  phosphorSet,
  swapIcon,
  type Document,
  type IconDrawing,
  type Node,
} from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind, iconNotice, ICON_NOTICE_PATH } from "./index";

const lines = lucideSet({
  set: "lucide", version: "1.96.0", license: "ISC", grid: 24, line: 2, tags: [], derived: { license: "ISC AND MIT", names: ["square"] },
  icons: { square: ["M3 3H21V21H3Z", []], slash: ["M4 20L20 4", []] },
});
const filled = phosphorSet(
  { set: "phosphor", version: "2.1.1", license: "MIT", grid: 256, weights: ["bold"], categories: [], tags: [], icons: { ring: [[], []] } },
  { bold: { set: "phosphor", version: "2.1.1", weight: "bold", icons: { ring: "M24 24H232V232H24ZM64 64V192H192V64Z" } } },
);
const made = (set: typeof lines, name: string): IconDrawing => {
  // The filled set of this test has one weight only.
  const drawing = iconDrawingOf(set, name, set.weights ? "bold" : undefined);
  if (typeof drawing === "string") throw new Error(drawing);
  return drawing;
};
const RED = { r: 200, g: 20, b: 20, a: 255 };
const icon = (id: string, drawing: IconDrawing, over: Partial<Node> = {}): Node => ({
  ...iconLayer({ drawing, x: 10, y: 20, size: 48, id: parseId(id), parent_id: parseId("root"), color: RED }),
  ...over,
});

function makeDoc(layers: Node[]): Document {
  const root: Node = {
    id: parseId("root"), kind: "frame", name: "root", parent_id: null, children: layers.map((layer) => layer.id), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [root, ...layers], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 128 }, alias: null }],
    components: [],
  } as unknown as Document;
}

const options = { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true } as const;
const htmlOf = (document: Document) => exportHtml(document, options).files.find((file) => file.path.endsWith(".html"))!.content;
const svgOf = (markup: string) => markup.match(/<svg[\s\S]*?<\/svg>/g) ?? [];

describe("export of icons", () => {
  it("draws a line icon as inline SVG in the color of the layer, fitted to its box", () => {
    const [svg] = svgOf(htmlOf(makeDoc([icon("a", made(lines, "square"))])));
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toContain('stroke="rgb(200,20,20)"');
    expect(svg).toContain('stroke-width="4"');
    expect(svg).toContain('stroke-linecap="round"');
    // The square reaches from 3 to 21 of 24: from 6 to 42 of 48.
    expect(svg).toContain("M6 6C");
    expect(svg).toContain(" 42 42");
    expect(svg).not.toContain('fill="rgb(200,20,20)"');
  });

  it("keeps the hole of a filled icon", () => {
    const [svg] = svgOf(htmlOf(makeDoc([icon("a", made(filled, "ring"))])));
    const d = svg!.match(/<path d="([^"]+)" fill="rgb\(200,20,20\)"\/>/)![1]!;
    // The outer outline runs one way, the inner one the other: nothing turns it round.
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d).toContain("M4.5 4.5C");
    expect(d).toContain("M12 12C12 ");
  });

  it("names an icon with a label and hides one without", () => {
    const labelled = icon("a", made(lines, "square"));
    labelled.icon = { ...labelled.icon!, label: 'Stop <"now">' };
    const [svg] = svgOf(htmlOf(makeDoc([labelled])));
    expect(svg).toContain('role="img" aria-label="Stop &lt;&quot;now&quot;&gt;"');
    expect(svg).not.toContain("aria-hidden");
    const react = exportReact(makeDoc([labelled]), { ...options, format: "react" }).files[0]!.content;
    expect(react).toContain('role: "img", "aria-label": "Stop <\\"now\\">"');
  });

  it("names an icon swapped in an instance by the label of the override, in HTML, React and Tailwind", () => {
    const mark = icon("mark", made(lines, "square"), { parent_id: parseId("c-root"), name: "mark" });
    mark.icon = { ...mark.icon!, label: "Component label" };
    const document = makeDoc([]);
    document.components = [{
      id: parseId("button"), name: "Button", root_node_id: parseId("c-root"),
      nodes: [
        { ...icon("c-root", made(lines, "square"), { parent_id: null, children: [parseId("mark")] }), kind: "frame", icon: undefined, surface: null } as Node,
        mark,
      ],
      overrides_whitelist: ["mark.icon"],
    }];
    const swapped = { ...made(filled, "ring"), icon: { ...made(filled, "ring").icon, label: "Stop" } };
    const use: Node = {
      id: parseId("use"), kind: "instance", name: "use", parent_id: null, children: [], visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 48, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: parseId("button"),
      overrides: { "mark.icon": swapped }, semantic_role: null,
    };
    document.manifest.pages[0]!.nodes = [{ ...document.manifest.pages[0]!.nodes[0]!, children: [parseId("use")] }, use];
    const all = (files: readonly { content: string }[]) => files.map((file) => file.content).join("\n");
    for (const code of [htmlOf(document), all(exportReact(document, { ...options, format: "react" }).files), all(exportTailwind(document).files)]) {
      expect(code).toMatch(/aria-label["']?\s*[:=]\s*"Stop"/);
      expect(code).not.toContain("Component label");
    }
  });

  it("names a button that holds nothing but a decorative icon by the layer", () => {
    const button = icon("a", made(lines, "square"), { semantic_role: "button", name: "Stop" });
    expect(htmlOf(makeDoc([button]))).toContain('<button type="button" aria-label="Stop" class=');
    const link = icon("a", made(lines, "square"), { semantic_role: "link", name: "Home" });
    expect(htmlOf(makeDoc([link]))).toContain('aria-label="Home"');
  });

  it("reads out the label of an icon that is private and included on purpose, and names its button by it", () => {
    const drawing = icon("a", { ...made(lines, "square") }, { name: "Layer name" });
    drawing.icon = { ...drawing.icon!, label: "Signed" };
    const button: Node = {
      ...icon("b", made(lines, "square"), { name: "Button layer", semantic_role: "button", children: [parseId("a")] }), kind: "frame", surface: null, icon: undefined,
    } as Node;
    const document = makeDoc([button]);
    document.manifest.pages[0]!.nodes.push({ ...drawing, parent_id: parseId("b") });
    document.manifest.pages[0]!.nodes[0]!.semantic_role = "private";
    const all = (files: readonly { content: string }[]) => files.map((file) => file.content).join("\n");
    for (const code of [htmlOf(document), all(exportReact(document, { ...options, format: "react" }).files), all(exportTailwind(document).files)]) {
      expect(code).toMatch(/aria-label["']?\s*[:=]\s*"Signed"/);
      expect(code).not.toMatch(/aria-label["']?\s*[:=]\s*"(Button layer|Layer name)"/);
    }
  });

  it("writes a token color as its variable", () => {
    const bound = icon("a", made(lines, "square"), { token_bindings: { fill: parseId("brand") } });
    const page = htmlOf(makeDoc([bound]));
    expect(page).toContain("color: var(--lh-token-brand)");
    const [svg] = svgOf(page);
    expect(svg).toContain('stroke="currentColor"');
    // The transparency is the token's; the drawing does not fade it a second time.
    expect(svg).not.toContain("opacity");
    const solid = icon("b", made(filled, "ring"), { token_bindings: { fill: parseId("brand") } });
    expect(svgOf(htmlOf(makeDoc([solid])))[0]).toContain('fill="currentColor"/>');
  });

  it.each([
    ["a line icon", made(lines, "square"), "stroke"],
    ["a filled icon", made(filled, "ring"), "fill"],
  ])("colors %s by its token in HTML, React and Tailwind, and follows the variable", (_name, drawing, paint) => {
    const document = makeDoc([icon("a", drawing, { token_bindings: { fill: parseId("brand") } })]);
    const read = () => {
      const all = (files: readonly { path: string; content: string }[]) => files.map((file) => file.content).join("\n");
      return {
        html: all(exportHtml(document, options).files),
        react: all(exportReact(document, { ...options, format: "react" }).files),
        project: all(exportReactProject(document).files),
        tailwind: all(exportTailwind(document).files),
      };
    };
    const first = read();
    // The layer takes the variable as its color, and the drawing takes the color of the layer.
    expect(first.html).toContain("color: var(--lh-token-brand)");
    expect(first.html).toContain(`${paint}="currentColor"`);
    expect(first.html).toContain("--lh-token-brand: rgba(1,2,3,0.502)");
    // The React component alone has no variables: it names the variable and keeps the value beside it.
    for (const react of [first.react, first.project]) {
      expect(react).toContain('color: "var(--lh-token-brand, rgba(1,2,3,0.502))"');
      expect(react).toContain(`${paint}=\\"currentColor\\"`);
    }
    expect(first.project).toContain("--lh-token-brand: rgba(1,2,3,0.502)");
    expect(first.tailwind).toContain("text-lh-brand");
    expect(first.tailwind).toContain(`${paint}="currentColor"`);
    expect(first.tailwind).toContain("--color-lh-brand: rgba(1,2,3,0.502)");

    document.tokens[0]!.value = { r: 9, g: 120, b: 60, a: 255 };
    const second = read();
    for (const [format, output] of Object.entries(second)) {
      if (format !== "react") expect(output, format).toMatch(/--(lh-token|color-lh)-brand: rgb\(9,120,60\)/);
      // Nothing carries the old color.
      expect(output, format).not.toContain("1,2,3");
    }
    expect(second.react).toContain('color: "var(--lh-token-brand, rgb(9,120,60))"');
  });

  it("shows the swapped icon", () => {
    const node = icon("a", made(lines, "square"));
    const before = svgOf(htmlOf(makeDoc([node])))[0]!;
    expect(swapIcon(node, made(lines, "slash"))).toBeNull();
    const after = svgOf(htmlOf(makeDoc([node])))[0]!;
    expect(after).not.toBe(before);
    expect(after).toContain("M8 40C");
  });

  it("carries the license of the sets it uses, in every package", () => {
    const document = makeDoc([icon("a", made(lines, "square")), icon("b", made(filled, "ring"))]);
    const notice = iconNotice(document)!;
    expect(notice).toContain("square (ISC AND MIT, 1.96.0)");
    expect(notice).toContain("ring (MIT, 2.1.1)");
    expect(notice).toContain("The MIT License (MIT) (for the icons listed above)");
    expect(notice).toContain("ISC License");
    const react = { ...options, format: "react" } as const;
    for (const files of [exportHtml(document, options).files, exportReact(document, react).files, exportReactProject(document).files, exportTailwind(document).files]) {
      expect(files.filter((file) => file.path === ICON_NOTICE_PATH).map((file) => file.content)).toEqual([notice]);
    }
  });

  it("adds no file to a document without icons", () => {
    const document = makeDoc([]);
    expect(iconNotice(document)).toBeNull();
    expect(exportHtml(document, options).files.map((file) => file.path)).not.toContain(ICON_NOTICE_PATH);
  });
});
