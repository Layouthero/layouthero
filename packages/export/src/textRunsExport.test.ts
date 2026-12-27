// `text.runs.1` in the code exports: parts of a text with their own style, and links as real `<a>` elements.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type ProjectFont, type TextBody } from "@layouthero/core";
import { exportFaces } from "./index";
import { exportHtml, exportReact, exportTailwind } from "./letters.test.util";

const node = (id: string, parent: string | null, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: parent ? "text" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function doc(text: Record<string, unknown>, over: Partial<Node> = {}, fonts: ProjectFont[] = []): Document {
  const body = { characters: "Read the terms now", font_size: 20, font_id: "inter-regular-4.0", ...text } as TextBody;
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [node("root", null, { children: [parseId("t")] }), node("t", "root", { text: body, ...over })], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
      required_features: ["text.runs.1", ...(fonts.length ? ["fonts.project.1"] : [])],
    },
    tokens: [], components: [], ...(fonts.length ? { fonts } : {}),
  } as unknown as Document));
}

const italicFont = { family: "Serif Italic", weight: 400, sha256: "a".repeat(64), name: "serif-italic.ttf", license: "OFL-1.1", source: { kind: "file" } } as unknown as ProjectFont;
const uprightFont = { ...italicFont, family: "Serif", sha256: "b".repeat(64), name: "serif.ttf" } as ProjectFont;

const outputs = (document: Document) => {
  const [html, react, tailwind] = [exportHtml(document, { format: "html" }), exportReact(document, { format: "react" }), exportTailwind(document)];
  const text = (out: typeof html) => out.files.map((file) => file.content).join("\n");
  return { html: text(html), react: text(react), tailwind: text(tailwind), diagnostics: html.diagnostics };
};

/** The rule of the class of a part of the text. */
const rule = (all: string, index: number): string => new RegExp(`\\.lh-t__r${index} \\{([^}]*)\\}`).exec(all)?.[1] ?? "";

describe("text.runs.1 in the export", () => {
  it("writes a part with its own weight, size, color and lines as a span with its rule", () => {
    const { html } = outputs(doc({
      runs: [{ start: 0, end: 4, font_weight: 700, font_size: 32, color: { r: 200, g: 0, b: 0, a: 255 }, underline: true, strikethrough: true }],
    }));
    expect(html).toContain('<span class="lh-t__r0">Read</span> the terms now');
    const css = rule(html, 0);
    expect(css).toContain("font-weight: 700;");
    expect(css).toContain("font-size: 32px;");
    expect(css).toContain("color: rgb(200,0,0);");
    expect(css).toContain("text-decoration-line: underline line-through;");
    // The numbers of the engine: thickness and distance from the baseline follow from the size.
    expect(css).toContain("text-decoration-thickness: 2px;");
    expect(css).toContain("text-underline-offset: 4px;");
    expect(css).toContain("text-decoration-skip-ink: none;");
    // The layer's size is 20 and its height is the font's own multiple: it stays a multiple for the larger part.
    expect(css).not.toContain("line-height");
    expect(html).toContain("font-synthesis: none;");
  });

  it("a link is a real <a> around its parts", () => {
    const link = "https://example.org/a?b=1&c=2";
    const { html, react, tailwind } = outputs(doc({
      runs: [{ start: 9, end: 11, link }, { start: 11, end: 14, link, font_weight: 700 }],
    }));
    const anchor = '<a href="https://example.org/a?b=1&amp;c=2" rel="noopener noreferrer">te<span class="lh-t__r2">rms</span></a>';
    expect(html).toContain(`Read the ${anchor} now`);
    expect(tailwind).toContain(anchor);
    expect(html).toContain(".lh-t a {\n  color: inherit;\n  text-decoration: none;\n}");
    expect(react).toContain(`React.createElement("a", {href: ${JSON.stringify(link)}, rel: "noopener noreferrer", style: {color: "inherit", textDecoration: "none"}}, "te", React.createElement("span"`);
    expect(react).toContain('"rms"');
  });

  it("an address that core refuses is never written as a link", () => {
    const document = doc({ runs: [{ start: 0, end: 4, link: "https://example.org/" }] });
    const body = document.manifest.pages[0]!.nodes[1]!.text as TextBody;
    body.runs![0]!.link = "javascript:alert(1)";
    const { html, react } = outputs(document);
    expect(html + react).not.toContain("javascript:");
    expect(html).not.toContain("<a href");
  });

  it("does not put a link inside a button or a link layer, and says so", () => {
    for (const semantic_role of ["button", "link"] as const) {
      const { html, diagnostics } = outputs(doc({ runs: [{ start: 0, end: 4, link: "https://example.org/" }] }, { semantic_role }));
      expect(html).not.toContain("<a href");
      expect(diagnostics.map((entry) => entry.ruleId)).toContain("TEXT_LINK_NESTED");
    }
  });

  it("keeps the parts of a button's text on one line", () => {
    const { html } = outputs(doc({ runs: [{ start: 0, end: 4, font_weight: 700 }] }, { semantic_role: "button" }));
    expect(html).toContain('<span><span class="lh-t__r0">Read</span> the terms now</span>');
  });

  it("uses the italic file of the project, and none where there is no italic", () => {
    const runs = [{ start: 0, end: 4, italic: true }];
    const italic = outputs(doc({ font_id: `font:${"b".repeat(64)}@400`, runs }, {}, [uprightFont, italicFont]));
    expect(rule(italic.html, 0)).toContain('font-family: "Serif Italic",');
    expect(rule(italic.html, 0)).not.toContain("font-style");

    const none = outputs(doc({ runs }));
    expect(rule(none.html, 0)).not.toContain("font-family");
    expect(none.html).not.toContain("italic");
    expect(none.html).toContain("font-synthesis: none;");
    expect(none.diagnostics.map((entry) => entry.ruleId)).toContain("FONT_ITALIC_MISSING");
  });

  it("gives a part of another family the line height of that family", () => {
    const { html } = outputs(doc({ runs: [{ start: 0, end: 4, font_family: "Amiri" }] }));
    expect(rule(html, 0)).toContain('font-family: "Amiri",');
    expect(rule(html, 0)).toContain("line-height: 1.758;");
    // A line height in px holds for every part.
    const px = outputs(doc({ line_height: 40, runs: [{ start: 0, end: 4, font_family: "Amiri" }] }));
    expect(rule(px.html, 0)).not.toContain("line-height");
  });

  it("cuts the parts after the spaces the engine leaves out of a line", () => {
    const { html } = outputs(doc({ characters: "one  \ntwo", align: "right", runs: [{ start: 3, end: 5, color: { r: 9, g: 9, b: 9, a: 255 } }, { start: 6, end: 9, font_weight: 700 }] }));
    expect(html).toContain('one\n<span class="lh-t__r2">two</span></p>');
  });

  it("brings the faces of the parts", () => {
    const faces = exportFaces(doc({ runs: [{ start: 0, end: 4, font_weight: 700 }, { start: 5, end: 8, font_family: "Amiri" }] })).map((face) => `${face.family} ${face.weight}`);
    expect(faces).toContain("Inter 400");
    expect(faces).toContain("Inter 700");
    expect(faces).toContain("Amiri 400");
  });

  it("a text without parts is written as before", () => {
    const { html } = outputs(doc({}));
    expect(html).toContain(">Read the terms now</p>");
    expect(html).not.toMatch(/font-synthesis|__r|<a |<span/);
  });

  it("leaves the letters as typed and lets the page change their case", () => {
    const { html, react } = outputs(doc({ runs: [{ start: 0, end: 4, case: "upper" }, { start: 5, end: 8, case: "lower" }] }));
    expect(html).toContain('<span class="lh-t__r0">Read</span>');
    expect(rule(html, 0)).toContain("text-transform: uppercase;");
    expect(rule(html, 2)).toContain("text-transform: lowercase;");
    expect(react).toContain('textTransform: "uppercase"');
  });

  it("capitalizes words one letter at a time, so every browser capitalizes the same ones", () => {
    const { html } = outputs(doc({ characters: "one-two", runs: [{ start: 0, end: 7, case: "title" }] }));
    expect(html).toContain('<span class="lh-t__r0">o</span>ne-<span class="lh-t__r2">t</span>wo');
    expect(rule(html, 0)).toContain("text-transform: uppercase;");
    expect(html).not.toContain("capitalize");
  });

  it("writes superscript and subscript as the engine places them", () => {
    const { html } = outputs(doc({ runs: [{ start: 0, end: 4, position: "super", underline: true }, { start: 5, end: 8, position: "sub", font_size: 30 }] }));
    expect(rule(html, 0)).toContain("font-size: 13px;");
    expect(rule(html, 0)).toContain("vertical-align: 7px;");
    // The line of a small letter follows its own size.
    expect(rule(html, 0)).toContain("text-underline-offset: 1px;");
    expect(rule(html, 2)).toContain("font-size: 20px;");
    expect(rule(html, 2)).toContain("vertical-align: -5px;");
  });

  it("writes the thickness, offset and color of an underline", () => {
    const { html } = outputs(doc({ runs: [{ start: 0, end: 4, underline: true, underline_thickness: 3.5, underline_offset: -2, underline_color: { r: 200, g: 0, b: 0, a: 255 } }] }));
    const css = rule(html, 0);
    expect(css).toContain("text-decoration-thickness: 3.5px;");
    expect(css).toContain("text-underline-offset: -2px;");
    expect(css).toContain("text-decoration-color: rgb(200,0,0);");
  });

  it("keeps a strikethrough as it is beside an underline with its own look", () => {
    const { html, react } = outputs(doc({ runs: [{ start: 0, end: 4, underline: true, strikethrough: true, underline_thickness: 5 }] }));
    // Two elements: a look set on one element would reach both of its lines.
    expect(html).toContain('<span class="lh-t__r0"><span class="lh-t__r0u">Read</span></span>');
    expect(rule(html, 0)).toContain("text-decoration-line: line-through;");
    expect(rule(html, 0)).toContain("text-decoration-thickness: 1px;");
    const inner = /\.lh-t__r0u \{([^}]*)\}/.exec(html)![1]!;
    expect(inner).toContain("text-decoration-line: underline;");
    expect(inner).toContain("text-decoration-thickness: 5px;");
    expect(react).toContain('React.createElement("span", {style: {textDecorationLine: "underline"');
  });
});
