import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind } from "./letters.test.util";

const BODY = { characters: "one two three four\nfive", font_size: 16, font_id: "inter-regular-4.0" };
const CLAMP = ["display: -webkit-box;", "-webkit-box-orient: vertical;", "-webkit-line-clamp: 3;", "overflow: hidden;"];

function documentWith(text: Record<string, unknown>, overrides: { root?: Partial<Node>; text?: Partial<Node> } = {}): Document {
  const node = (id: string, parent: string | null, children: string[], over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: parent ? "text" : "frame", name: id,
      parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 160, rotation: 0 },
      layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
      paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
      overrides: {}, semantic_role: null, ...over,
    }) as Node;
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "P", ordered_root_ids: [parseId("root")],
        nodes: [node("root", null, ["t"], { paint: { kind: "none" }, ...overrides.root }), node("t", "root", [], { text: { ...BODY, ...text } as TextBody, ...overrides.text })],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const page = (text: Record<string, unknown>, overrides: { root?: Partial<Node>; text?: Partial<Node> } = {}) =>
  exportHtml(documentWith(text, overrides), { format: "html" }).files.find((file) => file.path.endsWith(".html"))!.content;
const pageWithCut = (text: Record<string, unknown>, cutTexts: Readonly<Record<string, boolean>>, overrides: { root?: Partial<Node>; text?: Partial<Node> } = {}) =>
  exportHtml(documentWith(text, overrides), { format: "html", cutTexts }).files.find((file) => file.path.endsWith(".html"))!.content;
const body = (text: Record<string, unknown>) => page(text).slice(page(text).indexOf("<body>"));
const everything = (files: { content: unknown }[]) => files.map((file) => String(file.content)).join("\n");

describe("a line limit in the export", () => {
  it("puts the text in a box of that many lines, which the browser ends with an ellipsis", () => {
    const out = page({ line_limit: 3 });
    for (const rule of CLAMP) expect(out).toContain(rule);
    expect(out).toMatch(/<(div|span) class="lh-t__c">one two three four\nfive<\/(div|span)>/);
    expect(page({})).not.toContain("line-clamp");
  });

  it("holds the paragraphs and the lists of the text inside that box", () => {
    expect(body({ line_limit: 3, paragraph_spacing: 8 })).toMatch(/class="lh-t__c"><p class="lh-t__p"/);
    expect(body({ line_limit: 3, list_items: [{ paragraph: 0, kind: "bullet" }] })).toMatch(/class="lh-t__c"><ul role="list"/);
  });

  it("stands inside the wrappers that place and trim the text", () => {
    expect(body({ line_limit: 3, vertical_align: "bottom", trim: "cap" })).toMatch(/class="lh-t__v"><(div|span) class="lh-t__t"><(div|span) class="lh-t__c">/);
  });

  it("keeps hanging markers inside what it cuts", () => {
    const out = page({ line_limit: 3, hanging_bullets: true, list_items: [{ paragraph: 0, kind: "bullet" }] });
    expect(out).toMatch(/\.lh-t__c \{[^}]*margin-left: -[\d.]+em;[^}]*padding-left: [\d.]+em;/s);
  });

  it("is written for React and Tailwind too", () => {
    const react = everything(exportReact(documentWith({ line_limit: 3 }), { format: "react" }).files);
    expect(react).toContain('WebkitLineClamp: "3"');
    expect(react).toContain('display: "-webkit-box"');
    const tailwind = everything(exportTailwind(documentWith({ line_limit: 3 }), {}).files);
    // Wrappers are rules of the stylesheet there, like those of a trimmed text.
    expect(tailwind).toContain('class="lh-t__c"');
    expect(tailwind).toContain("-webkit-line-clamp: 3;");
    const project = everything(exportReactProject(documentWith({ line_limit: 3, wrap: "balance" }), {}).files);
    expect(project).toContain('WebkitLineClamp: "3"');
    expect(project).toMatch(/textWrap: "balance"|text-wrap: balance;/);
  });
});

describe("when the engine says whether a limited text is cut", () => {
  const item = (paragraph: number) => ({ paragraph, kind: "number" });

  it("writes no clamp for a text the engine did not cut, when its width cannot change", () => {
    const out = pageWithCut({ line_limit: 3 }, { t: false });
    expect(out).not.toContain("line-clamp");
    expect(out).not.toContain("lh-t__c");
    expect(out).not.toContain("clip-path");
    // Without a clamp there is no sign to keep room for, and no WebKit ragged rule.
    expect(pageWithCut({ line_limit: 2, align: "center" }, { t: false })).not.toContain("clip-path");
    expect(pageWithCut({ line_limit: 2, justify: true }, { t: false })).not.toContain("@supports");
    expect(everything(exportReact(documentWith({ line_limit: 3 }), { format: "react", cutTexts: { t: false } }).files)).not.toContain("WebkitLineClamp");
    expect(everything(exportTailwind(documentWith({ line_limit: 3 }), { cutTexts: { t: false } }).files)).not.toContain("-webkit-line-clamp");
  });

  it("keeps the clamp for a text the engine cut, and when the engine said nothing", () => {
    expect(pageWithCut({ line_limit: 3 }, { t: true })).toContain("-webkit-line-clamp: 3;");
    expect(pageWithCut({ line_limit: 3 }, { other: false })).toContain("-webkit-line-clamp: 3;");
    expect(page({ line_limit: 3 })).toContain("-webkit-line-clamp: 3;");
  });

  it("keeps the clamp when the width of an uncut text can change", () => {
    // Hug and fill take their width from what is around them.
    expect(pageWithCut({ line_limit: 3 }, { t: false }, { text: { size_mode: ["hug", "fixed"] } })).toContain("-webkit-line-clamp: 3;");
    expect(pageWithCut({ line_limit: 3 }, { t: false }, { text: { size_mode: ["fill", "fixed"] } })).toContain("-webkit-line-clamp: 3;");
    // A per-width value may give it another width at another width.
    expect(pageWithCut({ line_limit: 3 }, { t: false }, { text: { width_overrides: [{ range_ids: [{ value: "r" }], set: { size: { width: 120 } } }] } })).toContain("-webkit-line-clamp: 3;");
    // A parent that fills takes its width from the page.
    expect(pageWithCut({ line_limit: 3 }, { t: false }, { root: { size_mode: ["fill", "fixed"] } })).toContain("-webkit-line-clamp: 3;");
    // A grid that justifies stretches its cells to the track.
    const grid = { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "justify" } as Node["layout"];
    expect(pageWithCut({ line_limit: 3 }, { t: false }, { root: { layout: grid } })).toContain("-webkit-line-clamp: 3;");
    // A wrapping mode may break the lines another way.
    expect(pageWithCut({ line_limit: 3, wrap: "balance" }, { t: false })).toContain("-webkit-line-clamp: 3;");
  });

  it("writes no clamp for an uncut list, and keeps the markers of a cut one alone", () => {
    const list = { line_limit: 2, list_items: [item(0), item(1)] };
    const uncut = pageWithCut(list, { t: false });
    expect(uncut).not.toContain("line-clamp");
    expect(uncut).not.toContain("clip-path");
    expect(uncut).not.toMatch(/\.lh-t__li::before \{[^}]*overflow/);
    expect(pageWithCut(list, { t: true })).toMatch(/\.lh-t__li::before \{[^}]*overflow: hidden;/);
  });
});

describe("the floats that keep room for the sign in Chromium", () => {
  const floats = (text: Record<string, unknown>, cutTexts: Readonly<Record<string, boolean>>, overrides: { root?: Partial<Node>; text?: Partial<Node> } = {}) => pageWithCut(text, cutTexts, overrides);

  it("writes a tall float and a hidden sign float before a cut, centred or right-aligned text", () => {
    for (const align of ["center", "right"]) {
      const out = floats({ line_limit: 2, align }, { t: true });
      expect(out).toContain('<span class="lh-t__e"></span><span class="lh-t__s"></span>');
      expect(out).toMatch(/@supports \(not \(font: -apple-system-body\)\) and \(not \(-moz-appearance: none\)\) \{\s*\.lh-t__e \{ float: right; width: 0; height: calc\(1 \* 1lh\); \}/);
      expect(out).toContain(".lh-t__s { float: right; clear: right; visibility: hidden; }");
      // The sign is no letter of the text, and takes no place in a browser that needs no room for it.
      expect(out).toContain('.lh-t__s::before { content: "\u2026"; }');
      expect(out.slice(out.indexOf("<body>"))).not.toContain("…");
    }
    expect(floats({ line_limit: 3, align: "right" }, { t: true })).toContain("height: calc(2 * 1lh);");
    expect(everything(exportReact(documentWith({ line_limit: 2, align: "center" }), { format: "react", cutTexts: { t: true } }).files)).toContain('React.createElement("span", {className: "lh-t__s"})');
  });

  it("writes no floats for an uncut text or a left-aligned one, and writes them where the width can change", () => {
    expect(floats({ line_limit: 2, align: "center" }, { t: false })).not.toContain("lh-t__s");
    expect(floats({ line_limit: 2, align: "center" }, {})).not.toContain("lh-t__s");
    expect(floats({ line_limit: 2, align: "left" }, { t: true })).not.toContain("lh-t__s");
    // A width that can change keeps the floats too: the engine says what is cut.
    expect(floats({ line_limit: 2, align: "center" }, { t: true }, { text: { size_mode: ["hug", "fixed"] } })).toContain("lh-t__s");
    expect(floats({ line_limit: 2, align: "center" }, { t: true }, { root: { size_mode: ["fill", "fixed"] } })).toContain("lh-t__s");
  });

  it("writes no floats for blocks, justified texts, or right-to-left letters", () => {
    expect(floats({ line_limit: 2, align: "center", paragraph_spacing: 8 }, { t: true })).not.toContain("lh-t__s");
    expect(floats({ line_limit: 2, align: "center", list_items: [{ paragraph: 0, kind: "bullet" }] }, { t: true })).not.toContain("lh-t__s");
    expect(floats({ line_limit: 2, justify: true, align: "center" }, { t: true })).not.toContain("lh-t__s");
    expect(floats({ line_limit: 2, align: "right", characters: "שלום לכולם ושלום שוב" }, { t: true })).not.toContain("lh-t__s");
  });
});

describe("the sign WebKit writes where the engine cut nothing, when the width can change", () => {
  const list = { line_limit: 3, characters: "one two\nthree four\nfive", list_items: [{ paragraph: 0, kind: "bullet" }, { paragraph: 1, kind: "bullet" }, { paragraph: 2, kind: "bullet" }] };
  const fill: { text: Partial<Node> } = { text: { size_mode: ["fill", "fixed"] } };

  it("keeps the clamp and hides its sign in WebKit by a clear fill of the blocks", () => {
    const out = pageWithCut(list, { t: false }, fill);
    expect(out).toContain("-webkit-line-clamp: 3;");
    expect(out).toMatch(/@supports \(font: -apple-system-body\) \{\s*\.lh-t__c, \.lh-t__c p, \.lh-t__c li, \.lh-t__c h1, \.lh-t__c h2, \.lh-t__c h3 \{ -webkit-text-fill-color: transparent; \}/);
    // The letters and the markers keep the colour they have, also one that follows a theme.
    expect(out).toContain(".lh-t__f, .lh-t__f *, .lh-t__c li::before { -webkit-text-fill-color: currentColor; }");
    expect(out).toContain('<span class="lh-t__f">');
  });

  it("does the same for several paragraph blocks, and writes no such rule for a text the engine cut", () => {
    const out = pageWithCut({ line_limit: 3, paragraph_spacing: 8 }, { t: false }, fill);
    expect(out).toContain("-webkit-line-clamp: 3;");
    expect(out).toMatch(/@supports \(font: -apple-system-body\) \{[^}]*fill-color: transparent;/s);
    expect(pageWithCut({ line_limit: 3, paragraph_spacing: 8 }, { t: true }, fill)).not.toContain("fill-color: transparent");
    expect(pageWithCut(list, { t: true }, fill)).not.toContain("fill-color: transparent");
    // Fixed width keeps the repair of dropping the clamp, not this rule.
    expect(pageWithCut(list, { t: false })).not.toContain("fill-color: transparent");
  });

  it("keeps the colours of runs and links, and writes the rule for React and Tailwind", () => {
    const out = pageWithCut({ ...list, runs: [{ start: 0, end: 3, color: { r: 200, g: 30, b: 30, a: 255 } }, { start: 4, end: 7, link: "https://example.com" }] }, { t: false }, fill);
    expect(out).toMatch(/\.lh-t__r0 \{[^}]*color: rgb\(200,30,30\);/);
    expect(out).toContain('<span class="lh-t__r0">one</span>');
    expect(out).toContain('.lh-t a {\n  color: inherit;');
    const react = everything(exportReact(documentWith(list, fill), { format: "react", cutTexts: { t: false } }).files);
    expect(react).toMatch(/@supports \(font: -apple-system-body\) \{[^}]*fill-color: transparent;/s);
    expect(react).toContain('className: "lh-t__c"');
    expect(react).toContain('className: "lh-t__f"');
    expect(everything(exportTailwind(documentWith(list, fill), { cutTexts: { t: false } }).files)).toMatch(/@supports \(font: -apple-system-body\) \{[^}]*fill-color: transparent;/s);
  });
});

describe("a page that follows the window and is cut in some windows only", () => {
  const cutIn = (text: Record<string, unknown>, cut: boolean, windows: [number, boolean][], root: Partial<Node> = { size_mode: ["fill", "fixed"] }) =>
    exportHtml(documentWith(text, { root }), { format: "html", cutTexts: { t: cut }, cutWindows: { t: windows } }).files.find((file) => file.path.endsWith(".html"))!.content;
  const right = { line_limit: 2, align: "right" };
  const list = { line_limit: 3, characters: "one\ntwo\nthree", list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "bullet" })) };

  it("writes the rules of one browser for the windows where they are right", () => {
    // Cut on the narrowest phones and in the design, whole in between.
    expect(cutIn(right, true, [[20, true], [30, false], [40, true]])).toMatch(/@supports \(not[^{]*\{\s*@media \(max-width: 20px\), \(min-width: 40px\) \{/);
    expect(cutIn(right, false, [[20, true], [30, false]])).toMatch(/@media \(max-width: 20px\) \{\s*\.lh-t__e/);
    expect(cutIn(list, false, [[20, true], [30, false]])).toMatch(/@supports \(font[^{]*\{\s*@media \(min-width: 30px\) \{/);
    // One answer for every window needs no query, and none where nothing is to be done.
    expect(cutIn(right, true, [[20, true], [30, true]])).toMatch(/none\)\) \{\s*\.lh-t__e/);
    expect(cutIn(right, false, [[20, false]])).not.toContain("lh-t__e");
  });

  it("asks the design alone where the frame keeps its width", () => {
    expect(cutIn(right, true, [[20, false]], {})).toMatch(/none\)\) \{\s*\.lh-t__e/);
    expect(cutIn(right, false, [[20, true]], {})).not.toContain("lh-t__e");
  });
});

describe("the way lines wrap in the export", () => {
  it("balances each paragraph as a block of its own", () => {
    const out = page({ wrap: "balance" });
    expect(out).toContain("text-wrap: balance;");
    expect(out.slice(out.indexOf("<body>")).match(/<p class="lh-t__p"/g)).toHaveLength(2);
    expect(page({})).not.toContain("text-wrap");
  });

  it("writes the space that pretty keeps as one no line ends at, in that export only", () => {
    expect(body({ wrap: "pretty" })).toContain("one two three\u00a0four</p>");
    expect(body({})).not.toContain("\u00a0");
    // The parts of a styled text stay where they were.
    const styled = body({ wrap: "pretty", runs: [{ start: 14, end: 18, font_weight: 700 }] });
    expect(styled).toMatch(/one two three\u00a0<span class="lh-t__r1">four<\/span>/);
    const react = everything(exportReact(documentWith({ wrap: "pretty" }), { format: "react" }).files);
    expect(react).toContain("one two three\u00a0four");
  });
});

describe("a tab in a text", () => {
  it("is written as the space the editor draws for it", () => {
    expect(body({ characters: "one\ttwo" })).toContain("one two</p>");
    const styled = body({ characters: "one\ttwo three", runs: [{ start: 4, end: 7, font_weight: 700 }] });
    expect(styled).toMatch(/one <span class="lh-t__r1">two<\/span> three/);
    const react = everything(exportReact(documentWith({ characters: "one\ttwo" }), { format: "react" }).files);
    expect(react).toContain("one two");
    expect(react).not.toContain("one\ttwo");
  });
});

describe("what the browsers need to cut a text where the engine does", () => {
  const link = (start: number, end: number) => ({ start, end, link: "https://example.com" });
  const reactOf = (text: Record<string, unknown>) => everything(exportReact(documentWith(text), { format: "react" }).files);

  // WebKit writes a link that ends the box again, after the ellipsis, also when the limit leaves it out.
  it("follows a link that ends a text or a paragraph with an empty element", () => {
    const end = { line_limit: 1, runs: [link(19, 23)] };
    expect(body(end)).toMatch(/five<\/a><span><\/span><\/(div|span)>/);
    expect(body({ ...end, paragraph_spacing: 8 })).toMatch(/five<\/a><span><\/span><\/(p|span)>/);
    expect(body({ ...end, list_items: [{ paragraph: 1, kind: "bullet" }] })).toMatch(/five<\/a><span><\/span><\/(li|span)>/);
    expect(reactOf(end)).toMatch(/"five"\), React\.createElement\("span"\)/);
    expect(body({ line_limit: 1, runs: [link(0, 3)] })).not.toContain("<span></span>");
    expect(body({ runs: [link(19, 23)] })).not.toContain("<span></span>");
  });

  const item = (paragraph: number, level = 0) => ({ paragraph, kind: "number", ...(level ? { level } : {}) });

  // WebKit cuts the box of a positioned marker as if it were content: it writes "1…" for "1.".
  it("keeps the markers of a limited list out of what the browser cuts", () => {
    const cut = page({ line_limit: 2, list_items: [item(0), item(1)] });
    // Nothing else may be said about its room: with a margin or a padding the fault comes back.
    expect(cut).toMatch(/\.lh-t__li::before \{[^}]*text-indent: 0;\s*overflow: hidden;\s*\}/);
    expect(page({ list_items: [item(0), item(1)] })).not.toMatch(/\.lh-t__li::before \{[^}]*overflow/);
  });

  // WebKit places the ellipsis at the end of an item as if the item had no padding: it may stick out by as much.
  it("gives a limited list room at its sides for the padding of its items, and changes no other text", () => {
    const flat = { list_items: [item(0), item(1)] };
    expect(page({ line_limit: 2, ...flat })).toMatch(/\.lh-t__c \{[^}]*margin-left: -1\.6em;\s*margin-right: -1\.6em;\s*padding-left: 1\.6em;\s*padding-right: 1\.6em;/);
    expect(page({ line_limit: 2, ...flat })).toMatch(/clip-path: inset\(0px -1\.6em 0px -1\.6em\)/);
    // Items inside items add their padding.
    expect(page({ line_limit: 2, list_items: [item(0), item(1, 1)] })).toMatch(/\.lh-t__c \{[^}]*margin-left: -3\.2em;/);
    expect(page(flat)).not.toContain("clip-path");
    expect(page({ line_limit: 2 })).not.toContain("clip-path");
  });

  // Chromium places a centred or right-aligned line as if it had no ellipsis, and cuts the sign at the box's side.
  it("gives a limited text that is placed by its alignment room beside it for the ellipsis", () => {
    for (const align of ["center", "right", "left"]) {
      expect(page({ line_limit: 2, align })).toMatch(/\.lh-t__c \{[^}]*margin-left: -1em;\s*margin-right: -1em;\s*padding-left: 1em;\s*padding-right: 1em;/);
      expect(page({ line_limit: 2, align })).toMatch(/clip-path: inset\(0px -1em 0px -1em\)/);
      expect(page({ align })).not.toContain("clip-path");
    }
    // Where a list needs more room than that, it keeps it.
    expect(page({ line_limit: 2, align: "center", list_items: [item(0), item(1, 1)] })).toMatch(/\.lh-t__c \{[^}]*margin-left: -3\.2em;/);
  });

  // A space kept before the sign is not in Play, and WebKit cuts the sign on a full line to make room for it.
  it("drops the space the cut leaves before the ellipsis, where no other space could be lost", () => {
    const rule = /\.lh-t__c \{[^}]*white-space: pre-line;/;
    expect(page({ line_limit: 2 })).toMatch(rule);
    expect(reactOf({ line_limit: 2 })).toContain('whiteSpace: "pre-line"');
    for (const characters of ["two  spaces", "two\t tabs", " a start", "an end \nnext"]) {
      expect(page({ line_limit: 2, characters }), JSON.stringify(characters)).not.toMatch(rule);
    }
    // One tab is written as one space, which stays.
    expect(page({ line_limit: 2, characters: "a\ttab" })).toMatch(rule);
    expect(page({})).not.toContain("pre-line");
  });

  // WebKit draws letters past the ellipsis of a justified clamped box.
  it("does not justify a limited text in WebKit, and justifies it everywhere else", () => {
    const only = (align: string) => new RegExp(`@supports \\(font: -apple-system-body\\) and \\(-webkit-appearance: none\\) \\{\\s*\\.lh-t__c \\{\\s*text-align: ${align};`);
    expect(page({ line_limit: 2, justify: true })).toMatch(only("start"));
    expect(page({ line_limit: 2, justify: true, align: "center" })).toMatch(only("center"));
    expect(page({ line_limit: 2, justify: true })).toMatch(/text-align: justify;/);
    expect(page({ justify: true })).not.toContain("@supports");
    expect(page({ line_limit: 2 })).not.toContain("@supports");
    // The rule finds the box by its class also where the box has its styles in the element.
    const react = reactOf({ line_limit: 2, justify: true });
    expect(react).toContain('className: "lh-t__c"');
    expect(react).toMatch(only("start"));
    expect(everything(exportReactProject(documentWith({ line_limit: 2, justify: true }), {}).files)).toMatch(only("start"));
    expect(everything(exportTailwind(documentWith({ line_limit: 2, justify: true }), {}).files)).toMatch(only("start"));
    expect(reactOf({ line_limit: 2 })).not.toContain('className: "lh-t__c"');
  });

  // Firefox and WebKit put the ellipsis by the direction of the block, not by that of its letters.
  it("writes a limited text with right to left letters in paragraphs that say their direction", () => {
    for (const characters of ["שלום לכולם", "one\nשלום"]) {
      expect(body({ line_limit: 1, characters })).toMatch(/<(p|span) class="lh-t__p" dir="auto">/);
      expect(reactOf({ line_limit: 1, characters })).toContain('dir: "auto"');
      expect(body({ characters })).not.toContain("dir=");
    }
    expect(body({ line_limit: 1 })).not.toContain("dir=");
  });
});
