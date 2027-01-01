// Review fix 2: a new-tab link with an aria-label carries the phrase in that label and has no hidden span.
import { describe, expect, it } from "vitest";
import { parseId, type AccessibilitySettings, type Document, type ElementSettings, type Node, type Page } from "@layouthero/core";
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
const label = (textValue: string) => ({ accessibility: { label: textValue } as AccessibilitySettings });

function doc(language: string, nodes: Node[]): Document {
  const board = layer("board", { name: "Board", children: nodes.map((item) => item.id) });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-label"), project_id: parseId("proj-label"), title: "Labels",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z", language,
      pages: [{ id: parseId("p1"), name: "Home", nodes: [board, ...nodes], ordered_root_ids: [board.id] }] as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "export.reading.1"],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function labelledDoc(language = "en"): Document {
  return doc(language, [
    layer("own", { name: "Own frame", parent_id: parseId("board"), link: { to: "https://example.com/own", new_tab: true }, ...label("Read more") }),
    layer("named", { name: "Read story", parent_id: parseId("board"), link: { to: "https://example.com/named", new_tab: true } }),
    layer("private-frame", { name: "Private name", semantic_role: "private", parent_id: parseId("board"), link: { to: "https://example.com/private", new_tab: true } }),
    text("heading", "Heading", { element: { tag: "h2" } as ElementSettings, parent_id: parseId("board"), link: { to: "https://example.com/heading", new_tab: true }, ...label("Go deeper") }),
    text("plain", "Plain link", { parent_id: parseId("board"), link: { to: "https://example.com/plain", new_tab: true } }),
  ]);
}

const files = (result: { files: Array<{ path: string; content: string }> }) => Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const reactAll = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");

interface Anchor { attrs: string; content: string }
const anchors = (html: string): Anchor[] => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((found) => ({ attrs: found[1]!, content: found[2]! }));
const anchorTo = (html: string, href: string): Anchor => {
  const found = anchors(html).find((item) => item.attrs.includes(`href="${href}"`));
  if (!found) throw new Error(`no anchor to ${href}`);
  return found;
};
const ariaLabel = (anchor: Anchor): string | undefined => /aria-label="([^"]*)"/.exec(anchor.attrs)?.[1];
const hasHiddenPhrase = (anchor: Anchor): boolean => anchor.content.includes("clip-path:inset(50%)") && anchor.content.includes(" (opens in a new tab)");

describe("review fix 2: a label carries the new-tab phrase", () => {
  it("HTML adds the phrase to own, neutral and layer-name labels and omits the hidden span", () => {
    const page = files(exportHtml(labelledDoc(), { format: "html" }))["index.html"]!;
    for (const [href, wanted] of [
      ["https://example.com/own", "Read more (opens in a new tab)"],
      ["https://example.com/named", "Read story (opens in a new tab)"],
      ["https://example.com/private", "Private name (opens in a new tab)"],
      ["https://example.com/heading", "Go deeper (opens in a new tab)"],
    ] as const) {
      const found = anchorTo(page, href);
      expect(ariaLabel(found), href).toBe(wanted);
      expect(hasHiddenPhrase(found), href).toBe(false);
    }
    // Without an aria-label the hidden span stays.
    const plain = anchorTo(page, "https://example.com/plain");
    expect(ariaLabel(plain)).toBeUndefined();
    expect(hasHiddenPhrase(plain)).toBe(true);
  });

  it("Tailwind writes the same labels and hidden spans as HTML", () => {
    const html = files(exportHtml(labelledDoc(), { format: "html" }))["index.html"]!;
    const tailwind = files(exportTailwind(labelledDoc()))["index.html"]!;
    for (const href of ["https://example.com/own", "https://example.com/named", "https://example.com/private", "https://example.com/heading", "https://example.com/plain"]) {
      expect(ariaLabel(anchorTo(tailwind, href)), href).toBe(ariaLabel(anchorTo(html, href)));
      expect(hasHiddenPhrase(anchorTo(tailwind, href)), href).toBe(hasHiddenPhrase(anchorTo(html, href)));
    }
  });

  it("React puts the phrase in the label and drops the hidden phrase span there", () => {
    const react = reactAll(exportReact(labelledDoc(), { format: "react" }));
    for (const wanted of ["Read more (opens in a new tab)", "Read story (opens in a new tab)", "Private name (opens in a new tab)", "Go deeper (opens in a new tab)"]) {
      expect(react).toContain(`"aria-label": ${JSON.stringify(wanted)}`);
    }
    // Only the plain link's hidden span remains.
    expect(react.match(/" \(opens in a new tab\)"/g)).toHaveLength(1);
    expect(react).toContain('"aria-label": "Go deeper (opens in a new tab)"');
  });

  it("uses the page language's phrase, and English for an unsupported language", () => {
    const pl = files(exportHtml(labelledDoc("pl"), { format: "html" }))["index.html"]!;
    expect(ariaLabel(anchorTo(pl, "https://example.com/private"))).toBe("Private name (otwiera się w nowej karcie)");
    expect(ariaLabel(anchorTo(pl, "https://example.com/own"))).toBe("Read more (otwiera się w nowej karcie)");
    expect(anchorTo(pl, "https://example.com/own").attrs).not.toContain("lang=");
    const ja = files(exportHtml(labelledDoc("ja"), { format: "html" }))["index.html"]!;
    const own = anchorTo(ja, "https://example.com/own");
    expect(ariaLabel(own)).toBe("Read more (opens in a new tab)");
    expect(own.attrs).not.toContain("lang=");
    expect(hasHiddenPhrase(own)).toBe(false);
    const jaReact = reactAll(exportReact(labelledDoc("ja"), { format: "react" }));
    expect(jaReact).toContain('"aria-label": "Read more (opens in a new tab)"');
    expect(jaReact.match(/" \(opens in a new tab\)"/g)).toHaveLength(1);
  });
});
