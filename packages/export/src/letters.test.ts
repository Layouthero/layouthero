import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject } from "./index";

/** One text layer `t` in a frame. */
function documentWith(text: Record<string, unknown>, role: string | null = null): Document {
  const node = (id: string, parent: string | null, children: string[], over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: parent ? "text" : "frame", name: id,
      parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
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
        nodes: [
          node("root", null, ["t"], { paint: { kind: "none" } }),
          node("t", "root", [], { text: { characters: "Read the terms", font_id: "Inter", font_size: 16, ...text } as TextBody, semantic_role: role as Node["semantic_role"] }),
        ],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}
const file = (files: { path: string; content: string }[], end: string) => files.find((item) => item.path.endsWith(end))!.content;
const body = (document: Document) => file(exportHtml(document, { format: "html" }).files, ".html").replace(/^[\s\S]*?<div class="lh-document"[^>]*>/, "");
const jsx = (document: Document) => file(exportReact(document, { format: "react" }).files, ".tsx");
const open = '<span class="lh__letters">';

describe("the element around the letters", () => {
  it("holds the letters alone, inside every other element of the text", () => {
    expect(body(documentWith({}))).toMatch(new RegExp(`<p [^>]*>${open}Read the terms</span></p>`));
    expect(jsx(documentWith({}))).toContain('React.createElement("span", {className: "lh__letters"}, "Read the terms")');
    const styled = documentWith({ runs: [{ start: 0, end: 4, font_size: 30, link: "https://example.com/" }] });
    expect(body(styled)).toMatch(new RegExp(`<a [^>]*><span class="lh-t__r0">${open}Read</span></span></a>${open} the terms</span>`));
  });

  it.each([["a line", {}], ["paragraphs", { paragraph_spacing: 8 }], ["a list", { list_items: [{ paragraph: 0, kind: "bullet" }] }]] as const)("is the only one that asks for the true widths, and holds the emoji too: %s", (_name, over) => {
    const document = { ...documentWith({ characters: "Kawa 😀 i\nherbata", ...over }), script_fonts: { emoji: true } } as Document;
    const { files } = exportHtml(document, { format: "html", emojiFont: true });
    // On the element around it, Chrome on Linux would also lift the lines by a pixel, at every second size.
    expect(file(files, ".css").match(/^.*text-rendering.*$/gm)).toEqual([".lh__letters { text-rendering: geometricPrecision; line-height: 0; }"]);
    expect(file(files, ".html")).toContain(`${open}Kawa <span class="lh-emoji">😀</span> i`);
    expect(jsx(document)).not.toContain("textRendering");
  });

  it("has its rule in the stylesheet of the React components, and once in a React project", () => {
    const rule = ".lh__letters { text-rendering: geometricPrecision; line-height: 0; }";
    const { files } = exportReact(documentWith({}), { format: "react" });
    expect(file(files, ".css").match(/^.*lh__letters.*$/gm)).toEqual([rule]);
    // The components ask for the stylesheet they come with.
    expect(file(files, ".tsx")).toContain(`import "./${files.find((item) => item.path.endsWith(".css"))!.path}";`);
    expect(file(exportReactProject(documentWith({})).files, "styles.css").match(/^.*lh__letters.*$/gm)).toEqual([rule]);
    // A component without letters needs no rule.
    expect(exportReact(documentWith({ characters: "" }), { format: "react" }).files.map((item) => item.content).join("")).not.toContain("lh__letters");
  });

  it("has a line around it where the element of the layer lays its content out as a column", () => {
    // Without one the text would be as high as the element itself, which is nothing.
    for (const document of [documentWith({}, "button"), documentWith({ trim: "cap" })]) {
      expect(body(document)).toMatch(new RegExp(`<(span|div)[^>]*>${open}Read the terms</span></\\1>`));
      expect(body(document)).not.toMatch(new RegExp(`<button[^>]*>${open}`));
    }
  });

  it("is not written around nothing", () => {
    expect(body(documentWith({ characters: "" }))).not.toContain("lh__letters");
    expect(jsx(documentWith({ characters: "" }))).not.toContain("lh__letters");
    expect(body(documentWith({ characters: "" }, "button"))).not.toContain("<span");
  });
});
