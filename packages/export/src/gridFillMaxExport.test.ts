// Grid Fill with a maximum: a stretched item clamps to its maximum and the browser puts it at the
// start of the cell, but the engine centres or ends it. The export must keep the alignment, so a
// Fill axis with a real maximum is written as the alignment plus `100%` (the maximum and minimum
// already written clamp it, and `safe` keeps a minimum larger than the cell at the start, as the
// engine does). Start, justify and no-limit Fill axes keep `stretch` byte for byte.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type SizeMode } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const NO_LIMIT = 100_000;

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [NO_LIMIT, NO_LIMIT], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: null, surface: null,
    ...over,
  } as Node;
}

/** A two-column grid of width `width`; one child with the given mode, limits and span. */
function doc(
  align: "start" | "center" | "end" | "justify",
  child: Partial<Node> & { size_mode: [SizeMode, SizeMode] },
  width = 330,
): Document {
  const g = node("g", {
    kind: "frame",
    layout: { kind: "grid", columns: 2, gap: 10, row_gap: 6, padding: { top: 4, right: 5, bottom: 4, left: 5 }, align },
    geometry: { x: 0, y: 0, width, height: 400, rotation: 0 },
    children: [parseId("c")],
  });
  const c = node("c", { parent_id: parseId("g"), ...child });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "p", nodes: [g, c], ordered_root_ids: [g.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function rules(document: Document): Record<string, string> {
  const sheet = exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
  const out: Record<string, string> = {};
  for (const match of sheet.matchAll(/^\.(lh-[\w-]+) \{\n([\s\S]*?)\n\}/gm)) out[match[1]!] = match[2]!;
  return out;
}

function tailwindClasses(document: Document, id: string): string[] {
  const html = exportTailwind(document).files.find((f) => f.path === "index.html")!.content;
  return new RegExp(`class="([^"]*\\blh-${id})( [^"]*)?"`).exec(html)![2]!.trim().split(" ");
}

describe("grid Fill with a maximum keeps the cell alignment", () => {
  it("centres a Fill width with a maximum smaller than the cell", () => {
    const rule = rules(doc("center", { size_mode: ["fill", "fixed"], max: [50, NO_LIMIT] }))["lh-c"]!;
    expect(rule).toContain("justify-self: safe center;");
    expect(rule).toContain("width: 100%;");
    expect(rule).toContain("max-width: 50px;");
    expect(rule).not.toContain("justify-self: stretch;");
  });

  it("ends a Fill height with a maximum", () => {
    const rule = rules(doc("end", { size_mode: ["fixed", "fill"], max: [NO_LIMIT, 12] }))["lh-c"]!;
    expect(rule).toContain("align-self: safe end;");
    expect(rule).toContain("height: 100%;");
    expect(rule).toContain("max-height: 12px;");
    expect(rule).not.toContain("align-self: stretch;");
  });

  it("keeps the alignment on a spanning Fill width", () => {
    const rule = rules(doc("center", { size_mode: ["fill", "fixed"], max: [50, NO_LIMIT], grid_span: { columns: 2 } }))["lh-c"]!;
    expect(rule).toContain("grid-column: span 2;");
    expect(rule).toContain("justify-self: safe center;");
    expect(rule).toContain("width: 100%;");
  });

  it("keeps a minimum larger than the cell at the start through `safe`", () => {
    const rule = rules(doc("center", { size_mode: ["fill", "fixed"], min: [90, 0], max: [50, NO_LIMIT] }))["lh-c"]!;
    expect(rule).toContain("justify-self: safe center;");
    expect(rule).toContain("width: 100%;");
    expect(rule).toContain("min-width: 90px;");
  });

  it("leaves start and justify Fill axes stretched, byte for byte", () => {
    for (const align of ["start", "justify"] as const) {
      const rule = rules(doc(align, { size_mode: ["fill", "fill"], max: [50, 12] }))["lh-c"]!;
      expect(rule).toContain("justify-self: stretch;");
      expect(rule).toContain("align-self: stretch;");
      expect(rule).not.toMatch(/^\s*(width|height): 100%/m);
    }
  });

  it("leaves a centred Fill axis without a maximum stretched", () => {
    const rule = rules(doc("center", { size_mode: ["fill", "fill"], max: [NO_LIMIT, NO_LIMIT] }))["lh-c"]!;
    expect(rule).toContain("justify-self: stretch;");
    expect(rule).toContain("align-self: stretch;");
    expect(rule).not.toMatch(/^\s*(width|height): 100%/m);
  });

  it("React carries the same alignment", () => {
    const react = exportReact(doc("center", { size_mode: ["fill", "fixed"], max: [50, NO_LIMIT] }), { format: "react" }).files[0]!.content;
    expect(react).toContain('justifySelf: "safe center"');
    expect(react).toContain('width: "100%"');
    expect(react).toContain('maxWidth: "50px"');
  });

  it("Tailwind carries the same alignment", () => {
    expect(tailwindClasses(doc("center", { size_mode: ["fill", "fixed"], max: [50, NO_LIMIT] }), "c"))
      .toEqual(expect.arrayContaining(["[justify-self:safe_center]", "w-[100%]", "max-w-[50px]"]));
    expect(tailwindClasses(doc("end", { size_mode: ["fixed", "fill"], max: [NO_LIMIT, 12] }), "c"))
      .toEqual(expect.arrayContaining(["[align-self:safe_end]", "h-[100%]", "max-h-[12px]"]));
  });
});
