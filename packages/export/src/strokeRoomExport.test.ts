// Strokes that take space (`layout.space.1`) are padding on the frame and margin on the item in CSS.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromJson, type Document } from "@layouthero/core";
import { exportHtml, exportTailwind } from "./index";

const shared = (JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/layout-space-cases.json", import.meta.url), "utf8")) as Array<{ name: string; document?: unknown }>)
  .filter((entry) => entry.document !== undefined);

const load = (name: string): Document => fromJson(JSON.stringify(shared.find((entry) => entry.name === name)!.document));
const htmlOf = (document: Document): string => exportHtml(document, { format: "html" }).files.find((file) => file.path.endsWith(".html"))!.content;
const rule = (html: string, id: string): string => new RegExp(`\\.lh-id-${id} \\{([^}]*)\\}`).exec(html)?.[1] ?? new RegExp(`\\.lh-${id} \\{([^}]*)\\}`).exec(html)![1]!;

describe("export of strokes that take space", () => {
  it("adds the inner part of the frame's stroke to its padding", () => {
    const html = htmlOf(load("strokes: inside stroke of the frame"));
    expect(rule(html, "frame")).toContain("padding: 10px 10px 10px 10px;");
  });

  it("keeps the outer part of an item's stroke free as margin, added to a negative gap", () => {
    const html = htmlOf(load("strokes: with a negative gap"));
    expect(rule(html, "frame")).toContain("padding: 4px 4px 4px 12px;");
    expect(rule(html, "a")).toContain("margin: 3px 3px 3px -5px;");
  });

  it("writes nothing of it without the flag", () => {
    const html = htmlOf(load("strokes: flag off keeps the boxes"));
    expect(rule(html, "frame")).toContain("padding: 4px 4px 4px 4px;");
  });

  it("is in the Tailwind export too", () => {
    const files = exportTailwind(load("strokes: inside stroke of the frame")).files;
    expect(files.find((file) => file.path.endsWith(".html"))!.content).toContain("p-[10px_10px_10px_10px]");
  });
});
