// @vitest-environment jsdom
// Review fix 3: a linked layer whose content gives no words and no label takes its own name in HTML,
// Tailwind and React. A labelled icon or text names the link itself.
import { describe, expect, it } from "vitest";
import { iconDrawingOf, iconLayer, lucideSet, parseId, type Document, type Node, type Page } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const lines = lucideSet({
  set: "lucide", version: "1.96.0", license: "ISC", grid: 24, line: 2, tags: [], derived: { license: "ISC AND MIT", names: ["square"] },
  icons: { square: ["M3 3H21V21H3Z", []] },
});
const drawing = iconDrawingOf(lines, "square");
if (typeof drawing === "string") throw new Error(drawing);

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: over.kind ?? "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: over.size_mode ?? ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: over.component_ref ?? null,
  overrides: over.overrides ?? {}, semantic_role: over.semantic_role ?? null, ...over,
});
const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as Node["text"] });
const icon = (id: string, parent: string, over: Partial<Node> = {}): Node => ({
  ...iconLayer({ drawing, x: 4, y: 4, size: 32, id: parseId(id), parent_id: parseId(parent), color: { r: 20, g: 20, b: 20, a: 255 } }),
  ...over,
});
const imageFill = { fills: [{ id: "photo", visible: true, opacity: 1, blend: "normal", paint: { kind: "image" as const, asset_ref: "assets/photo.png", status: "ok" as const } }] };

function linkedNamesDoc(): Document {
  const frames: Node[] = [
    layer("icon-unlabelled", { name: "Icon link", parent_id: parseId("board"), children: [parseId("icon-a")], link: { to: "https://example.com/unlabelled" } }),
    layer("icon-labelled", { name: "Labelled icon frame", parent_id: parseId("board"), children: [parseId("icon-b")], link: { to: "https://example.com/labelled" } }),
    layer("text-link", { name: "Text frame", parent_id: parseId("board"), children: [parseId("text-child")], link: { to: "https://example.com/text" } }),
    layer("picture-link", { name: "Picture link", parent_id: parseId("board"), children: [parseId("picture-child")], link: { to: "https://example.com/picture" } }),
  ];
  const board = layer("board", { name: "Board", children: frames.map((item) => item.id) });
  const nodes: Node[] = [
    board, ...frames,
    icon("icon-a", "icon-unlabelled"),
    icon("icon-b", "icon-labelled", { accessibility: { label: "Gear icon" } }),
    text("text-child", "Read more", { parent_id: parseId("text-link") }),
    layer("picture-child", { kind: "rect", name: "Picture fill", parent_id: parseId("picture-link"), surface: imageFill as Node["surface"] }),
  ];
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-names"), project_id: parseId("proj-names"), title: "Names",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: [{ id: parseId("p1"), name: "Home", nodes, ordered_root_ids: [parseId("board")] }] as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "export.reading.1", "paint.fills", "icons.1"],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const files = (result: { files: Array<{ path: string; content: string }> }) => Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const reactAll = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");
const anchorTo = (html: string, href: string): string => {
  const found = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].find((item) => item[1]!.includes(`href="${href}"`));
  if (!found) throw new Error(`no anchor to ${href}`);
  return found[0];
};
const ariaLabel = (anchor: string): string | undefined => /aria-label="([^"]*)"/.exec(/^<a\b([^>]*)>/.exec(anchor)?.[1] ?? "")?.[1];

describe("review fix 3: a linked layer with only a picture gets its own name", () => {
  it("HTML and Tailwind name the empty-content links and leave labelled icons and text to name themselves", () => {
    for (const [label, html] of [
      ["html", files(exportHtml(linkedNamesDoc(), { format: "html" }))["index.html"]!],
      ["tailwind", files(exportTailwind(linkedNamesDoc()))["index.html"]!],
    ] as const) {
      expect(ariaLabel(anchorTo(html, "https://example.com/unlabelled")), label).toBe("Icon link");
      const labelled = anchorTo(html, "https://example.com/labelled");
      expect(ariaLabel(labelled), label).toBeUndefined();
      expect(labelled, label).toContain('role="img" aria-label="Gear icon"');
      const words = anchorTo(html, "https://example.com/text");
      expect(ariaLabel(words), label).toBeUndefined();
      expect(words, label).toContain("Read more");
      expect(ariaLabel(anchorTo(html, "https://example.com/picture")), label).toBe("Picture link");
    }
  });

  it("React names them in the same way", () => {
    const react = reactAll(exportReact(linkedNamesDoc(), { format: "react" }));
    expect(react).toContain('"aria-label": "Icon link"');
    expect(react).toContain('"aria-label": "Picture link"');
    expect(react).not.toContain('"aria-label": "Labelled icon frame"');
    expect(react).not.toContain('"aria-label": "Text frame"');
    expect(react).toContain('"aria-label": "Gear icon"');
    expect(react).toContain("Read more");
  });
});

// A layer marked decorative is artwork. A link on it is still a link: it keeps a name, from where it leads, and no
// screen reader setting of the artwork may hide it.
function decorativeLinksDoc(): Document {
  const decorative = { accessibility: { decorative: true } } as Partial<Node>;
  const nodes: Node[] = [
    layer("board", { name: "Board", children: ["to-url", "to-page", "to-layer", "to-mail", "heading", "tile"].map((id) => parseId(id)) }),
    layer("to-url", { kind: "rect", name: "Blue blob", parent_id: parseId("board"), link: { to: "https://example.com/a" }, ...decorative }),
    layer("to-page", { name: "Arrow art", parent_id: parseId("board"), children: [parseId("arrow")], link: { to: "page:p2" }, ...decorative }),
    icon("arrow", "to-page"),
    layer("to-layer", { kind: "rect", name: "Photo art", parent_id: parseId("board"), surface: imageFill as Node["surface"], link: { to: "node:prices" }, ...decorative }),
    layer("to-mail", { kind: "rect", name: "Envelope", parent_id: parseId("board"), link: { to: "mailto:hi@example.com" }, ...decorative }),
    layer("heading", { name: "Flourish", parent_id: parseId("board"), element: { tag: "h2" } as Node["element"], link: { to: "https://example.com/h" }, ...decorative }),
    layer("tile", { name: "Prices", parent_id: parseId("board") }),
  ];
  const prices = layer("prices", { name: "Price list", parent_id: parseId("board") });
  nodes[0]!.children.push(prices.id);
  nodes.push(prices);
  const about = layer("about-board", { name: "About board" });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-deco"), project_id: parseId("proj-deco"), title: "Deco",
      created_at: "2026-12-28T00:00:00.000Z", updated_at: "2026-12-28T00:00:00.000Z",
      pages: [
        { id: parseId("p1"), name: "Home", nodes, ordered_root_ids: [parseId("board")] },
        { id: parseId("p2"), name: "About us", nodes: [about], ordered_root_ids: [about.id] },
      ] as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "export.reading.1", "paint.fills", "icons.1"],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

/** The names of the anchors, and of every element around one, that a screen reader does not hear. */
function hiddenAnchors(html: string): string[] {
  const dom = new DOMParser().parseFromString(html, "text/html");
  return [...dom.querySelectorAll("a")].filter((anchor) => anchor.closest('[aria-hidden="true"]')).map((anchor) => anchor.getAttribute("href")!);
}

describe("a link on a decorative layer keeps its name", () => {
  const names: Array<[string, string]> = [
    ["https://example.com/a", "example.com/a"],
    ["about-us.html", "About us"],
    ["#price-list", "Price list"],
    ["mailto:hi@example.com", "hi@example.com"],
    ["https://example.com/h", "example.com/h"],
  ];
  it("in HTML and Tailwind", () => {
    for (const [label, html] of [
      ["html", files(exportHtml(decorativeLinksDoc(), { format: "html" }))["index.html"]!],
      ["tailwind", files(exportTailwind(decorativeLinksDoc()))["index.html"]!],
    ] as const) {
      expect(hiddenAnchors(html), label).toEqual([]);
      for (const [href, name] of names) expect(ariaLabel(anchorTo(html, href)), `${label} ${href}`).toBe(name);
      // The artwork inside stays decoration.
      expect(anchorTo(html, "about-us.html"), label).toContain('aria-hidden="true"');
    }
  });

  it("in React", () => {
    const react = reactAll(exportReact(decorativeLinksDoc(), { format: "react" }));
    for (const [href, name] of names) {
      const at = react.indexOf(`href: ${JSON.stringify(href)}`);
      expect(at, href).toBeGreaterThan(-1);
      const element = react.slice(react.lastIndexOf('React.createElement("a"', at), react.indexOf(" }, ", at));
      expect(element, href).toContain(`"aria-label": ${JSON.stringify(name)}`);
      expect(element, href).not.toContain('"aria-hidden"');
    }
  });
});
