// V5-E03 (0.3.10) with the looks of controls of 0.3.8: a look may have another language or other letters than the
// control at rest. The export writes `lang` for it and brings the font it is drawn with.
import { describe, expect, it } from "vitest";
import { CJK_FONTS, cjkFontFile, fromJson, parseId, toJson, type Component, type Document, type Node, type TextBody } from "@layouthero/core";
import { cjkFontsOf, exportHtml, exportReact, exportTailwind } from "./index";

const node = (id: string, kind: Node["kind"], parent: string | null, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 160, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});

const look = (id: string, text: Record<string, unknown>): Component => ({
  id: parseId(id), name: id, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
  nodes: [
    node(`${id}-root`, "frame", null, { children: [parseId(`${id}-label`)], semantic_role: "button" }),
    node(`${id}-label`, "text", `${id}-root`, { text: { font_size: 20, font_id: "inter-regular-4.0", ...text } as TextBody }),
  ],
});

/** A button whose hover look is `hover`, in a project whose letters are Japanese. */
const doc = (rest: Record<string, unknown>, hover: Record<string, unknown>): Document =>
  fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [parseId("use")], nodes: [node("use", "instance", null, { component_ref: parseId("rest") })] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [look("rest", rest), look("over", hover)], script_fonts: { cjk: "ja" },
    component_sets: [{ id: parseId("button"), name: "Button", axes: [{ name: "Tone", values: ["Rest", "Over"], states: { hover: "Over" } }], members: [{ component_id: parseId("rest"), values: ["Rest"] }, { component_id: parseId("over"), values: ["Over"] }] }],
  } as unknown as Document));

const [JA, , KO] = CJK_FONTS;
const outputs = (document: Document) => {
  const options = { format: "html" as const, cjkFonts: [JA!, KO!] };
  const all = [exportHtml(document, options), exportReact(document, { ...options, format: "react" }), exportTailwind(document, options)];
  return all.map((out) => out.files.map((file) => file.content).join("\n"));
};

describe.each([
  ["another language for the same letters", { characters: "日本" }, { characters: "日本", language: "ko" }],
  ["other words, from Latin to Korean", { characters: "Press" }, { characters: "한국어" }],
])("a look with %s", (_name, rest, hover) => {
  const document = doc(rest, hover);

  it("brings the font of that language, with its letters", () => {
    const korean = cjkFontsOf(document).find(({ font }) => font === KO);
    expect(korean?.letters).toContain(hover.characters[0]);
    for (const out of outputs(document)) expect(out).toContain(cjkFontFile(KO!));
  });

  it("says the language of the look", () => {
    const [html, react, tailwind] = outputs(document);
    expect(html).toMatch(/lang="ko"/);
    expect(react).toMatch(/lang: "ko"|lang="ko"/);
    expect(tailwind).toMatch(/lang="ko"/);
    for (const out of [html, react]) expect(out).toContain("LayoutHero CJK ko");
  });
});

it("writes no second copy of the words for a look that changes nothing about them", () => {
  const [html] = outputs(doc({ characters: "日本" }, { characters: "日本" }));
  expect(html).not.toContain("lh__w1");
});
