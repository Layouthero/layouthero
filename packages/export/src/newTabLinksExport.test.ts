// New-tab links (`links.site.1`): target and rel for an address, and the hidden phrase in the page's language.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type ElementSettings, type Node, type Page } from "@layouthero/core";
import cases from "../../core/src/__fixtures__/links-site-export-cases.json";
import { exportHtml, exportReact, exportTailwind } from "./index";
import { newTabNote } from "./siteLinks";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 400, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: over.semantic_role ?? null, ...over,
});

const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as Node["text"] });

function documentOf(nodes: Node[], over: Partial<Document["manifest"]> = {}): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-tab"), project_id: parseId("proj-tab"), title: "Tabs",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: [{ id: parseId("p1"), name: "Home", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id) }] as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1", "export.reading.1"], ...over,
    },
    tokens: [], components: [],
  } as unknown as Document));
}

const files = (result: { files: Array<{ path: string; content: string }> }) =>
  Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const all = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");

function site(language?: string, languageText = "Order coffee for your home"): Document {
  const nodes: Node[] = [
    layer("board", { name: "Board", children: [parseId("direct"), parseId("around"), parseId("run"), parseId("legacy")] }),
    layer("direct", { name: "Direct", link: { to: "https://example.com/new", new_tab: true }, parent_id: parseId("board") }),
    text("around", "Heading", { element: { tag: "h2" } as ElementSettings, link: { to: "https://example.com/h2", new_tab: true }, parent_id: parseId("board") }),
    text("run", languageText, { parent_id: parseId("board"), text: { runs: [{ start: 0, end: 5, link: "https://example.com/run", link_new_tab: true }] } as Node["text"] }),
    text("legacy", "Old link", { parent_id: parseId("board"), text: { runs: [{ start: 4, end: 8, link: "https://example.com/old" }] } as Node["text"] }),
  ];
  return documentOf(nodes, language ? { language } : {});
}

describe("point 3: new-tab links", () => {
  it("writes target and rel for an address, and no hidden phrase for a plain link", () => {
    const html = files(exportHtml(site(), { format: "html" }))["index.html"]!;
    expect(html).toMatch(/<a href="https:\/\/example\.com\/new" target="_blank" rel="noopener" [^>]*>/);
    expect(html).toMatch(/<a href="https:\/\/example\.com\/h2" target="_blank" rel="noopener" [^>]*>/);
    expect(html).toMatch(/<a href="https:\/\/example\.com\/run" target="_blank" rel="noopener"[^>]*>/);
    expect(html.match(/ \(opens in a new tab\)/g)).toHaveLength(3);
    expect(html).toMatch(/<a href="https:\/\/example\.com\/old" rel="noopener noreferrer">(?:<span class="lh__letters">)?link(?:<\/span>)?<\/a>/);
    expect(html).not.toContain('noreferrer" class="lh-site-link"');
  });

  it("says the hidden phrase in the page's language, and English with lang=en for another", () => {
    const pl = files(exportHtml(site("pl", "Zamów kawę do domu"), { format: "html" }))["index.html"]!;
    expect(pl).toContain('lang="pl"');
    expect(pl.match(/ \(otwiera się w nowej karcie\)/g)).toHaveLength(3);
    const ja = files(exportHtml(site("ja", "コーヒーを注文する"), { format: "html" }))["index.html"]!;
    expect(ja).toContain('lang="ja"');
    // The empty linked frame says the English phrase in its own name label; its span is gone.
    expect(ja.match(/<span[^>]*lang="en"[^>]*> \(opens in a new tab\)<\/span>/g)).toHaveLength(2);
    expect(ja).toContain('aria-label="Direct (opens in a new tab)"');
  });

  it("hides the phrase without taking space or painting", () => {
    const html = files(exportHtml(site(), { format: "html" }))["index.html"]!;
    expect(html).toMatch(/<span style="[^"]*position:absolute[^"]*overflow:hidden[^"]*clip-path:inset\(50%\)[^"]*"> \(opens in a new tab\)<\/span>/);
  });

  it("React and Tailwind write the same target, rel and hidden phrase", () => {
    const source = site();
    const tailwind = files(exportTailwind(source))["index.html"]!;
    expect(tailwind).toMatch(/<a href="https:\/\/example\.com\/new" target="_blank" rel="noopener"/);
    expect(tailwind.match(/ \(opens in a new tab\)/g)).toHaveLength(3);
    const react = all(exportReact(source, { format: "react" }));
    expect(react.match(/"target": "_blank", "rel": "noopener"/g) ?? react.match(/target: "_blank", rel: "noopener"/g)).not.toBeNull();
    expect(react.match(/\\?"target\\?": \\?"_blank\\?", \\?"rel\\?": \\?"noopener\\?"|target: \\?"_blank\\?", rel: \\?"noopener\\?"/g)?.length).toBeGreaterThanOrEqual(3);
    expect(react.match(/ \(opens in a new tab\)/g)).toHaveLength(3);
  });

  for (const item of cases.newTabPhrases) {
    it(`phrase for ${item.language}`, () => {
      expect(newTabNote(item.language)).toEqual({ text: item.text, ...(item.lang ? { lang: item.lang } : {}) });
    });
  }
});
