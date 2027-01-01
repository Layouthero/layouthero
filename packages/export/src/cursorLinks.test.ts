// Review fix 1: a link keeps the browser's hand cursor; the resets do not set cursor.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type ElementSettings, type Node, type Page } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: over.kind ?? "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: over.size_mode ?? ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: over.component_ref ?? null,
  overrides: over.overrides ?? {}, semantic_role: over.semantic_role ?? null, ...over,
});
const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as Node["text"] });

function doc(): Document {
  const nodes: Node[] = [
    layer("board", { name: "Board", children: [parseId("frame"), parseId("heading"), parseId("run")] }),
    layer("frame", { name: "Linked frame", link: { to: "page:p1" }, parent_id: parseId("board") }),
    text("heading", "Linked heading", { element: { tag: "h2" } as ElementSettings, link: { to: "page:p1" }, parent_id: parseId("board") }),
    text("run", "Run target", { parent_id: parseId("board"), text: { characters: "Run target", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 3, link: "https://example.com/new", link_new_tab: true }] } as Node["text"] }),
  ];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-cursor"), project_id: parseId("proj-cursor"), title: "Cursor",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: [{ id: parseId("p1"), name: "Home", nodes, ordered_root_ids: [parseId("board")] }] as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1", "export.reading.1"],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const files = (result: { files: Array<{ path: string; content: string }> }) => Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const all = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");

describe("review fix 1: the hand cursor stays", () => {
  it("HTML and Tailwind resets do not set cursor", () => {
    const html = files(exportHtml(doc(), { format: "html" }))["index.html"]!;
    expect(html).toContain(":where(a.lh-site-link)");
    expect(html).not.toMatch(/cursor:\s*inherit/);
    const tailwind = files(exportTailwind(doc()));
    expect(tailwind["tailwind.css"]).toContain(":where(a.lh-site-link)");
    expect(tailwind["tailwind.css"]).not.toMatch(/cursor:\s*inherit/);
  });

  it("React inline link styles do not set cursor", () => {
    const react = all(exportReact(doc(), { format: "react" }));
    expect(react).toContain('textDecoration: "none"');
    expect(react).not.toContain('cursor: "inherit"');
  });
});
