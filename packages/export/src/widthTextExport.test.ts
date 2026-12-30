import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromJson, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./letters.test.util";
import { scaledDocument } from "./scaleDocument";

const cases = JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/width-text-cases.json", import.meta.url), "utf8")) as {
  layout: { document: Record<string, unknown> };
};
const load = (): Document => fromJson(JSON.stringify(cases.layout.document));
const nodeOf = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
const file = (result: { files: { path: string; content: string }[] }, end: string) => result.files.find((item) => item.path.endsWith(end))!.content;

/** The declarations of the narrow range for one selector of a style sheet, of all its rules. */
function narrow(css: string, selector: string): string {
  const block = css.slice(css.indexOf("@media (0px <= width < 500px)"));
  return block.split("\n}")[0]!.split(`${selector} {`).slice(1).map((rule) => rule.slice(0, rule.indexOf("}"))).join("");
}

describe("text per width in the export", () => {
  it("writes the sizes of the range in its media query, over the text style", () => {
    const page = file(exportHtml(load(), { format: "html" }), ".html");
    expect(narrow(page, ".lh-title")).toContain("font-size: 20px;");
    expect(narrow(page, ".lh-title")).toContain("line-height: 24px;");
    expect(narrow(page, ".lh-styled")).toContain("font-size: 12px;");
    expect(narrow(page, ".lh-styled")).toContain("line-height: 14px;");
    expect(narrow(page, ".lh-spaced")).toContain("letter-spacing: 2px;");
    expect(narrow(page, ".lh-spaced")).not.toContain("font-size");
    expect(narrow(page, ".lh-plain")).toContain("line-height: 30px;");
  });

  it("writes them for React and Tailwind", () => {
    const react = exportReact(load(), { format: "react" }).files.map((item) => item.content).join("\n");
    expect(narrow(react, ".lh-id-title")).toContain("font-size: 20px !important;");
    const tailwind = exportTailwind(load()).files.map((item) => item.content).join("\n");
    expect(narrow(tailwind, ".lh-title")).toContain("font-size: 20px;");
  });

  it("sizes a superscript without a size of its own with the text, and keeps a run with one", () => {
    const document = load();
    const title = nodeOf(document, "title");
    title.text!.runs = [{ start: 0, end: 2, position: "super" }, { start: 3, end: 5, font_size: 40 }] as never;
    const page = file(exportHtml(document, { format: "html" }), ".html");
    expect(page).toMatch(/\.lh-title__r0 \{[^}]*font-size: var\(--lh-script-size, 21px\);/);
    expect(page).toMatch(/\.lh-title__r0 \{[^}]*vertical-align: var\(--lh-super-rise, 11px\);/);
    // The narrow size is 20 px: the engine rounds its raised letters to 13 px, 7 px above the line.
    expect(narrow(page, ".lh-title")).toContain("--lh-script-size: 13px;");
    expect(narrow(page, ".lh-title")).toContain("--lh-super-rise: 7px;");
    expect(page).toMatch(/\.lh-title__r2 \{[^}]*font-size: 40px;/);
  });

  it("trims each width to its own cap height", () => {
    const document = load();
    nodeOf(document, "title").text = { ...nodeOf(document, "title").text!, trim: "cap" } as never;
    const page = file(exportHtml(document, { format: "html" }), ".html");
    const wide = /\.lh-title__t \{[^}]*margin-top: (-[0-9.]+)px/.exec(page)![1]!;
    const small = /margin-top: (-[0-9.]+)px/.exec(narrow(page, ".lh-title__t"))![1]!;
    expect(Number(small)).toBeGreaterThan(Number(wide));
    const react = exportReact(document, { format: "react" }).files.map((item) => item.content).join("\n");
    expect(narrow(react, ".lh-title__t")).toContain("margin-top:");
    expect(react).toContain('className: "lh-title__t"');
  });

  it("scales the sizes of a range with the rest", () => {
    const scaled = scaledDocument(load(), 2);
    expect(nodeOf(scaled, "title").width_overrides![0]!.set.text).toEqual({ font_size: 40, line_height: 48 });
  });
});
