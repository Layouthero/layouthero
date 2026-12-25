// Fills on the letters of a text whose letters stand out of its box, are cut at a number of lines or stand in a
// list. CSS cuts a background to the letters inside the element's box only, leaves positioned boxes out of it and,
// in Firefox, draws the ellipsis with the transparent fill.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { exportHtml, exportReact } from "./index";

const stop = (id: string, offset: number, r: number, b: number) => ({ id, offset, color: { r, g: 0, b, a: 255 } });
const painted = (x1: number, y1: number) => ({
  on_content: true,
  fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1, y1, stops: [stop("a", 0, 200, 0), stop("b", 1, 0, 200)] } } }],
});

function documentWith(text: Record<string, unknown>, surface: unknown = painted(0, 1)): Document {
  const node = (id: string, parent: string | null, children: string[], over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: parent ? "text" : "frame", name: id,
      parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
      paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
      overrides: {}, semantic_role: null, ...over,
    }) as Node;
  const body = { characters: "one two three\nfour", font_size: 20, font_id: "inter-regular-4.0", line_height: 24, ...text } as TextBody;
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "P", ordered_root_ids: [parseId("root")],
        nodes: [node("root", null, ["t"], { paint: { kind: "none" } }), node("t", "root", [], { text: body, surface: surface as Node["surface"] })],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const file = (files: { path: string; content: unknown }[], end: string) => String(files.find((item) => item.path.endsWith(end))!.content);
const html = (text: Record<string, unknown>, surface?: unknown) => file(exportHtml(documentWith(text, surface), { format: "html" }).files, ".html");
const react = (text: Record<string, unknown>, surface?: unknown) => {
  const { files } = exportReact(documentWith(text, surface), { format: "react" });
  return { code: file(files, ".tsx"), css: file(files, ".react.css") };
};
const rule = (page: string, selector: string) => page.slice(page.indexOf(`${selector} {`), page.indexOf("}", page.indexOf(`${selector} {`)));
const items = [{ paragraph: 0, kind: "number" }, { paragraph: 1, kind: "number" }];

describe("painted letters in the export", () => {
  it("leave a text that keeps its letters inside its box as it was", () => {
    const page = html({});
    expect(page).not.toContain("lh-t__p");
    expect(rule(page, ".lh-t")).toContain("background-clip: text;");
  });

  it("stand in a box as large as a trimmed text reaches, with the gradient where the layer has it", () => {
    const page = html({ trim: "cap" });
    const paint = rule(page, ".lh-t__p");
    expect(paint).toContain("background-clip: text;");
    expect(rule(page, ".lh-t")).not.toContain("background-image");
    expect(rule(page, ".lh-t")).toContain("-webkit-text-fill-color: transparent;");
    const above = Number(/margin: -([\d.]+)px 0px;/.exec(paint)![1]);
    expect(above).toBeGreaterThan(0);
    expect(paint).toContain(`height: calc(100% + ${Number((2 * above).toFixed(4))}px);`);
    // The layer's own box is the middle of the grown one: the stops move in by what was added.
    const [, first, last] = /linear-gradient\(to bottom, rgba?\([^)]*\) ([\d.]+)%, .*rgba?\([^)]*\) ([\d.]+)%\)/.exec(paint)!;
    expect(Number(first)).toBeCloseTo((above / (100 + 2 * above)) * 100, 2);
    expect(Number(last)).toBeCloseTo(((100 + above) / (100 + 2 * above)) * 100, 2);
    // With colors forced the letters take the color of the system, on the box that is painted too.
    expect(page).toContain('.lh-id-t > [class$="__p"] {');
    const written = react({ trim: "cap" });
    expect(written.code).toContain('className: "lh-t__p"');
    expect(written.css).toContain('> [class$="__p"]');
  });

  it("are written for the markers of a list without positioned boxes", () => {
    const page = html({ list_items: items });
    expect(page).not.toContain("position: relative;\n  margin: 0;");
    expect(rule(page, ".lh-t__li::before")).toContain("display: inline-block;");
    expect(rule(page, ".lh-t__li::before")).not.toContain("position:");
    expect(react({ list_items: items }).css).toContain("display: inline-block;");
    // A list without paint keeps its markers as they were.
    expect(rule(html({ list_items: items }, null), ".lh-t__li::before")).toContain("position: absolute;");
  });

  it("keep the ellipsis of a cut text visible in Firefox", () => {
    for (const text of [{ line_limit: 1 }, { line_limit: 2, paragraph_spacing: 8 }, { line_limit: 2, list_items: items }]) {
      const page = html(text);
      expect(page, JSON.stringify(text)).toContain("@supports (-moz-appearance: none)");
      expect(page).toContain('class="lh-t__f"');
      const written = react(text);
      expect(written.code).toContain('className: "lh-t__f"');
      expect(written.css).toContain("@supports (-moz-appearance: none)");
    }
    expect(html({})).not.toContain("-moz-appearance");
    expect(html({ line_limit: 1 }, null)).not.toContain("-moz-appearance");
  });
});
