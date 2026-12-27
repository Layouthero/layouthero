// `text.paragraph.1` in the code exports: own alignment and line height, and which value wins.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type TextBody } from "@layouthero/core";
import { textCharacters } from "./textCss";
import { exportHtml, exportTailwind } from "./letters.test.util";

const node = (id: string, parent: string | null, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: parent ? "text" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function doc(text: Record<string, unknown>, over: Partial<Node> = {}): Document {
  const body = { characters: "Hello", font_size: 20, font_id: "inter-regular-4.0", ...text } as TextBody;
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [node("root", null, { children: [parseId("t")] }), node("t", "root", { text: body, ...over })], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("ty"), name: "Body", kind: { kind: "typography" }, alias: null, value: { font_family: "Inter", font_size: 18, line_height: 30, font_weight: 400 } }],
    components: [],
  } as unknown as Document));
}

const cssOf = (document: Document) => {
  const files = exportHtml(document, { format: "html" }).files;
  const all = files.map((file) => file.content).join("\n");
  return { align: /text-align:\s*([^;}\n]+)/.exec(all)?.[1], lineHeight: /line-height:\s*([^;}\n]+)/.exec(all)?.[1] };
};

describe("text.paragraph.1 in the export", () => {
  it("writes the side and the height in px, and the defaults of the engine without them", () => {
    expect(cssOf(doc({}))).toEqual({ align: "start", lineHeight: "1.21" });
    for (const align of ["left", "center", "right"]) expect(cssOf(doc({ align })).align).toBe(align);
    expect(cssOf(doc({ line_height: 28 })).lineHeight).toBe("28px");
  });

  it("the text style wins for the line height, the layer for the alignment", () => {
    const styled = doc({ align: "right", line_height: 60 }, { token_bindings: { typography: parseId("ty") } });
    expect(cssOf(styled)).toEqual({ align: "right", lineHeight: "30px" });
  });

  it("the letter spacing of the text style is written, and nothing without one", () => {
    const styled = doc({}, { token_bindings: { typography: parseId("ty") } });
    const spaced = (px?: number): Document => ({ ...styled, tokens: styled.tokens.map((token) => ({ ...token, value: { ...(token.value as object), ...(px === undefined ? {} : { letter_spacing: px }) } })) as Document["tokens"] });
    const text = (document: Document) => [exportHtml(document, { format: "html" }), exportTailwind(document)].map((out) => out.files.map((file) => file.content).join("\n"));
    const [html, tailwind] = text(spaced(-0.5));
    expect(html).toMatch(/letter-spacing:\s*-0\.5px/);
    expect(tailwind).toContain("tracking-[-0.5px]");
    for (const none of [undefined, 0]) for (const out of text(spaced(none))) expect(out).not.toMatch(/letter-spacing|tracking-/);
    expect(exportHtml(spaced(2), { format: "html" }).diagnostics.map((entry) => entry.ruleId)).not.toContain("TYPOGRAPHY_NOT_EXPORTED");
  });

  it("writes the layer's own letter spacing; a text style that states one wins, one that states none leaves it", () => {
    const spacingOf = (document: Document) =>
      [exportHtml(document, { format: "html" }), exportHtml(document, { format: "react" }), exportTailwind(document)].map((out) => {
        const all = out.files.map((file) => file.content).join("\n");
        return /(?:letter-?spacing"?:\s*"?|tracking-\[)(-?[\d.]+)px/i.exec(all)?.[1];
      });
    for (const px of [-1, 4]) expect(spacingOf(doc({ letter_spacing: px }))).toEqual([`${px}`, `${px}`, `${px}`]);
    for (const none of [{}, { letter_spacing: 0 }, { letter_spacing: "2px" }]) expect(spacingOf(doc(none))).toEqual([undefined, undefined, undefined]);
    const styled = doc({ letter_spacing: 4 }, { token_bindings: { typography: parseId("ty") } });
    const withStyle = (letter_spacing: number): Document => ({ ...styled, tokens: styled.tokens.map((token) => ({ ...token, value: { ...(token.value as object), letter_spacing } })) as Document["tokens"] });
    expect(spacingOf(styled)).toEqual(["4", "4", "4"]);
    expect(spacingOf(withStyle(-2))).toEqual(["-2", "-2", "-2"]);
    expect(spacingOf(withStyle(0))).toEqual([undefined, undefined, undefined]);
  });

  it("leaves out a value nothing can use, as the engine does", () => {
    expect(cssOf(doc({ align: "justify", line_height: 1.4 }))).toEqual(cssOf(doc({})));
  });

  it("leaves out spaces at the end of a line only when a side is set", () => {
    const text = { characters: " a  b \n \nc\t", font_size: 16, font_id: "inter-regular-4.0" };
    expect(textCharacters(text)).toBe(text.characters);
    expect(textCharacters({ ...text, align: "center" })).toBe(" a  b\n\nc");
  });

  it("React and Tailwind carry the same values", () => {
    const document = doc({ align: "center", line_height: 28 });
    const react = exportHtml(document, { format: "react" }).files.map((file) => file.content).join("\n");
    expect(react).toMatch(/text-?align"?:\s*"?center/i);
    expect(react).toMatch(/line-?height"?:\s*"?28px/i);
    const html = exportTailwind(document).files.find((file) => file.path === "index.html")!.content;
    expect(html).toMatch(/class="[^"]*\btext-center\b[^"]*"/);
    expect(html).toMatch(/class="[^"]*\bleading-\[28px\]/);
  });
});
