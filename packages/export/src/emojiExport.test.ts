// `text.emoji.1` in the code exports: each emoji in an element of its own that takes the font of the build.
import { describe, expect, it } from "vitest";
import { EMOJI_FONT_FILE, fromJson, parseId, toJson, type Document, type Node, type TextBody } from "@layouthero/core";
import { emojiTextOf, exportHtml, exportReact, exportTailwind, fontNotice } from "./index";

const node = (id: string, parent: string | null, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: parent ? "text" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

function doc(text: Record<string, unknown>, emoji: boolean, over: Partial<Node> = {}): Document {
  const body = { characters: "Go 👨‍👩‍👧 now ©", font_size: 20, font_id: "inter-regular-4.0", ...text } as TextBody;
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [node("root", null, { children: [parseId("t")] }), node("t", "root", { text: body, ...over })], ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
      required_features: ["text.runs.1", ...(emoji ? ["text.emoji.1"] : [])],
    },
    tokens: [], components: [], ...(emoji ? { script_fonts: { emoji: true } } : {}),
  } as unknown as Document));
}

const text = (out: ReturnType<typeof exportHtml>) => out.files.map((file) => file.content).join("\n");
const outputs = (document: Document, emojiFont = true) => {
  const [html, react, tailwind] = [exportHtml(document, { format: "html", emojiFont }), exportReact(document, { format: "react", emojiFont }), exportTailwind(document, { emojiFont })];
  return { html: text(html), react: text(react), tailwind: text(tailwind), rules: html.diagnostics.map((entry) => entry.ruleId) };
};

const FAMILY = "👨‍👩‍👧";

describe("text.emoji.1 in the export", () => {
  it("names the emoji font among the fonts of the package only where it is there", () => {
    const named = (emoji: boolean, emojiFont: boolean) =>
      exportHtml(doc({}, emoji), { format: "html", emojiFont, fonts: [{ family: "Inter" }] as never }).diagnostics.find((entry) => entry.ruleId === "FONT_EMBEDDED")?.message;
    expect(named(true, true)).toContain("the font Inter, LayoutHero Emoji. Browsers");
    expect([named(true, false), named(false, true)].map((message) => /font Inter\. Browsers/.test(message!))).toEqual([true, true]);
  });

  it("writes each emoji in its own element and loads the font of the build", () => {
    const { html, react, tailwind, rules } = outputs(doc({}, true));
    expect(html).toContain(`Go <span class="lh-emoji">${FAMILY}</span> now ©`);
    expect(html).toMatch(/\.lh-emoji \{[^}]*font-family: "LayoutHero Emoji";/);
    expect(html).toContain(`url("fonts/${EMOJI_FONT_FILE}")`);
    // As in the engine an emoji makes no line higher: its element adds nothing to the height of the line.
    expect(html).toMatch(/\.lh-emoji \{[^}]*line-height: 0;/);
    expect(react).toContain('lineHeight: "0"');
    expect(react).toContain(`"Go ", React.createElement("span", {style: `);
    expect(react).toContain(`"LayoutHero Emoji"`);
    expect(react).toContain(`, "${FAMILY}"), " now ©"`);
    expect(tailwind).toContain(FAMILY);
    expect(tailwind).toContain("LayoutHero Emoji");
    expect(rules).not.toContain("EMOJI_FONT_NOT_EMBEDDED");
  });

  it("changes no byte of a design that does not draw color emoji", () => {
    const plain = doc({}, false);
    const [with_, without] = [outputs(plain, true), outputs(plain, false)];
    expect(with_).toEqual(without);
    expect(with_.html).not.toContain("lh-emoji");
    expect(with_.rules).not.toContain("EMOJI_FONT_NOT_EMBEDDED");
  });

  it("without the font the text stays as it is and a finding says so", () => {
    const { html, react, rules } = outputs(doc({}, true), false);
    expect(html).not.toContain("lh-emoji");
    expect(react).not.toContain("LayoutHero Emoji");
    expect(rules).toContain("EMOJI_FONT_NOT_EMBEDDED");
  });

  it("a run that ends inside an emoji ends behind it", () => {
    // UTF-16: "Go " is three units, the first person two; the run ends between the person and the joiner.
    const { html } = outputs(doc({ runs: [{ start: 0, end: 5, font_weight: 700 }] }, true));
    expect(html).toContain(`<span class="lh-t__r0"><span class="lh__letters">Go <span class="lh-emoji">${FAMILY}</span></span></span><span class="lh__letters"> now ©</span>`);
  });

  it("keeps the emoji and the words one line inside a column", () => {
    const { html, react } = outputs(doc({}, true, { semantic_role: "button" }));
    expect(html).toContain(`<span><span class="lh__letters">Go <span class="lh-emoji">${FAMILY}</span> now ©</span></span>`);
    expect(react).toContain(`React.createElement("span", null, React.createElement("span", {className: "lh__letters"}, "Go ", React.createElement("span"`);
  });

  it("keeps the variation selector inside the sign, with the font of the build", () => {
    // The font of the build says, in a cmap format 14 table, that every base of it takes U+FE0F as its default
    // variation, so the cluster stays in the font in every browser. The selector is part of the emoji stretch,
    // and a bare © is a letter of the text, not an emoji: it stays outside any element.
    const { html, react, tailwind } = outputs(doc({ characters: "Love ❤️ ⚠️ ©️ ©" }, true));
    expect(html).toContain('<span class="lh-emoji">❤️</span>');
    expect(html).toContain('<span class="lh-emoji">⚠️</span>');
    expect(html).toContain('<span class="lh-emoji">©️</span> ©');
    expect(html).not.toContain("lh-vs16");
    expect(react).toContain('"❤️"');
    expect(react).not.toContain('fontFamily: "sans-serif"');
    expect(tailwind).toContain('<span class="lh-emoji">❤️</span>');
  });

  it("keeps a joined sign whole: a variation selector inside it does not split it", () => {
    // The selector that asks for the color form stands inside joined signs too (2764 FE0F 200D 1F525). Cutting
    // there loses the ligature of the joiner: the sign falls apart into two pictures.
    const { html, react } = outputs(doc({ characters: "❤️‍🔥 🏳️‍🌈 👁️‍🗨️ 🧑‍⚕️ 🏃🏽‍♀️‍➡️ 1️⃣ #️⃣" }, true));
    expect(html).toContain('<span class="lh-emoji">❤️‍🔥</span>');
    expect(html).toContain('<span class="lh-emoji">🏳️‍🌈</span>');
    expect(html).toContain('<span class="lh-emoji">👁️‍🗨️</span>');
    expect(html).toContain('<span class="lh-emoji">🧑‍⚕️</span>');
    expect(html).toContain('<span class="lh-emoji">🏃🏽‍♀️‍➡️</span>');
    expect(html).toContain('<span class="lh-emoji">1️⃣</span>');
    expect(html).toContain('<span class="lh-emoji">#️⃣</span>');
    expect(react).toContain('"❤️‍🔥"');
    expect(react).not.toContain('"❤"), React.createElement');
  });

  it("writes emoji in paragraphs and list items", () => {
    const { html } = outputs(doc({ characters: `one ${FAMILY}\ntwo ❤️`, paragraphs: [{ list: "bullet" }, { list: "bullet" }] }, true));
    expect(html).toContain(`<span class="lh-emoji">${FAMILY}</span>`);
    expect(html).toContain('<span class="lh-emoji">❤️</span>');
  });

  it("keeps a whole emoji in a text cut to one line", () => {
    const { html } = outputs(doc({ characters: "one 😀 two three four", line_limit: 1 }, true));
    expect(html).toContain("-webkit-line-clamp: 1;");
    expect(html).toContain('<span class="lh-emoji">😀</span>');
  });

  it("keeps an emoji in its colors under a fill on the letters", () => {
    const surface = {
      on_content: true,
      fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 0, y1: 1, stops: [{ id: "a", offset: 0, color: { r: 200, g: 0, b: 0, a: 255 } }, { id: "b", offset: 1, color: { r: 0, g: 0, b: 200, a: 255 } }] } } }],
    } as Node["surface"];
    const { html, react } = outputs(doc({ characters: "Hi 😀" }, true, { surface }));
    expect(html).toContain("background-clip: text;");
    expect(html).toContain('<span class="lh-emoji">😀</span>');
    // The layer paints its letters with a transparent fill; the emoji span takes the text color back,
    // so the sign keeps the colors of the emoji font as on the canvas.
    expect(html).toMatch(/\.lh-emoji \{[^}]*-webkit-text-fill-color: currentColor;/);
    expect(react).toContain('WebkitTextFillColor: "currentColor"');
  });

  it("names the emoji of the design for cutting the font, and its license", () => {
    expect(emojiTextOf(doc({ characters: `a ${FAMILY} b ❤️ ©` }, true))).toBe(`${FAMILY}❤️`);
    expect(emojiTextOf(doc({}, false))).toBe("");
    const notice = fontNotice([], [], true);
    expect(notice).toContain(EMOJI_FONT_FILE);
    expect(notice).toContain("Permission is hereby granted");
    expect(fontNotice([], [])).not.toContain(EMOJI_FONT_FILE);
  });
});
