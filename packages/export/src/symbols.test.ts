import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

/** One text layer `t` in a frame, with the given characters. */
function documentWith(characters: string, role: string | null = null): Document {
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
          node("t", "root", [], { text: { characters, font_id: "Inter", font_size: 16 } as TextBody, semantic_role: role as Node["semantic_role"] }),
        ],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const file = (files: { path: string; content: string }[], end: string) => files.find((item) => item.path.endsWith(end))!.content;
const body = (document: Document) => file(exportHtml(document, { format: "html" }).files, ".html");
const jsx = (document: Document) => file(exportReact(document, { format: "react" }).files, ".tsx");

describe("a text of only private-use letters in the export", () => {
  it("stays a letter of the page, hidden from screen readers", () => {
    const symbol = String.fromCodePoint(0xe123);
    const html = body(documentWith(symbol));
    expect(html).toContain(symbol);
    expect(html).toMatch(/<p[^>]*aria-hidden="true"[^>]*>/);
    const react = jsx(documentWith(symbol));
    expect(react).toContain(symbol);
    expect(react).toContain('"aria-hidden": true');
  });

  it("does not hide a text that also has ordinary letters", () => {
    const mixed = documentWith(`Home ${String.fromCodePoint(0xe123)}`);
    expect(body(mixed)).not.toMatch(/<p[^>]*aria-hidden/);
    expect(jsx(mixed)).not.toContain('"aria-hidden": true');
  });

  it("names a button of only a symbol by its layer name", () => {
    for (const role of ["button", "link"]) {
      const symbol = documentWith(String.fromCodePoint(0xe123), role);
      expect(body(symbol)).toContain('aria-label="t"');
      // A thing to press is never hidden from the person who needs its name.
      expect(body(symbol)).not.toContain("aria-hidden");
      expect(jsx(symbol)).not.toContain("aria-hidden");
    }
  });
});
