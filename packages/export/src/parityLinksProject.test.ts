// Point 5: React and Tailwind say the same as HTML, and a React project links across its page files.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type ElementSettings, type Node, type Page } from "@layouthero/core";
import { exportHtml, exportReact, exportReactProject, exportTailwind } from "./index";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: over.component_ref ?? null,
  overrides: over.overrides ?? {}, semantic_role: over.semantic_role ?? null, ...over,
});

const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as Node["text"] });

function documentOf(pages: Array<{ id: string; name: string; nodes: Node[] }>, components: Document["components"] = []): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-parity"), project_id: parseId("proj-parity"), title: "Parity",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes,
        ordered_root_ids: page.nodes.filter((item) => !item.parent_id).map((item) => item.id),
      })) as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1", "export.reading.1"],
    },
    tokens: [], components,
  } as unknown as Document));
}

const filesOf = (result: { files: Array<{ path: string; content: string }> }) =>
  Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const allOf = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");
const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((found) => found[1]!);

function site(): Document {
  const card: Document["components"] = [{
    id: parseId("card-comp"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: [],
    nodes: [layer("tpl", { name: "Card" })],
  }];
  const home: Node[] = [
    layer("home-board", { name: "Home board", children: [parseId("to-about"), parseId("to-target"), parseId("run-to-target"), parseId("inst-home")] }),
    layer("to-about", { name: "About link", link: { to: "page:p2" }, parent_id: parseId("home-board") }),
    text("to-target", "Pricing heading", { element: { tag: "h2" } as ElementSettings, link: { to: "node:target" }, parent_id: parseId("home-board") }),
    text("run-to-target", "See our target", { parent_id: parseId("home-board"), text: { runs: [{ start: 8, end: 14, link: "node:target" }] } as Node["text"] }),
    layer("inst-home", { kind: "instance", name: "Home instance", component_ref: parseId("card-comp"), link: { to: "node:target", new_tab: false } as never, parent_id: parseId("home-board") }),
  ];
  const about: Node[] = [
    layer("about-board", { name: "About board", children: [parseId("back-home"), parseId("target"), parseId("same-target")] }),
    layer("back-home", { name: "Back home", link: { to: "page:p1" }, parent_id: parseId("about-board") }),
    text("target", "Target heading", { name: "Target heading", element: { tag: "h2" } as ElementSettings, parent_id: parseId("about-board") }),
    layer("same-target", { name: "Same page target", link: { to: "node:target" }, parent_id: parseId("about-board") }),
  ];
  return documentOf([{ id: "p1", name: "Home", nodes: home }, { id: "p2", name: "About us", nodes: about }], card);
}

describe("point 5: React, React project and Tailwind agree with HTML", () => {
  it("writes the same hrefs, classes and anchors in HTML and Tailwind for every page", () => {
    const source = site();
    const html = filesOf(exportHtml(source, { format: "html" }));
    const tailwind = filesOf(exportTailwind(source));
    expect(hrefs(tailwind["index.html"]!)).toEqual(hrefs(html["index.html"]!));
    expect(hrefs(tailwind["about-us.html"]!)).toEqual(hrefs(html["about-us.html"] ?? html["about-us.html"] ?? html["about-us.html"] ?? ""));
    // Target anchor from the home page points at the heading on the second page.
    expect(hrefs(html["index.html"]!)).toContain("about-us.html#target-heading");
    expect(hrefs(html["about-us.html"]!)).toContain("#target-heading");
    expect(hrefs(html["about-us.html"]!)).toContain("index.html");
    for (const page of ["index.html", "about-us.html"]) {
      expect(tailwind[page]).toContain("lh-site-link");
    }
    expect(tailwind["index.html"]).toContain('style="display:contents"');
    expect(tailwind["about-us.html"]).toContain('id="target-heading"');
    expect(html["about-us.html"]).toContain('id="target-heading"');
    expect(html["index.html"]).not.toContain('id="target-heading"');
    expect(tailwind["tailwind.css"]).toContain(":where(a.lh-site-link)");
    expect(tailwind["tailwind.css"]).not.toMatch(/outline:\s*none/);
  });

  it("writes the same hrefs, classes, anchors and new-tab phrase in React", () => {
    const source = site();
    const html = filesOf(exportHtml(source, { format: "html" }));
    const react = allOf(exportReact(source, { format: "react" }));
    for (const href of ["about-us.html#target-heading", "#target-heading", "index.html"]) {
      expect(react).toContain(`href: ${JSON.stringify(href)}`);
    }
    expect(html["index.html"]).toContain('href="about-us.html#target-heading"');
    expect(html["about-us.html"]).toContain('href="#target-heading"');
    expect(html["about-us.html"]).toContain('href="index.html"');
    expect(react).toContain('className: "lh-node lh-kind-text lh-id-to-target lh-site-link"');
    expect(react).toContain('id: "target-heading"');
    expect(react).toContain('display: "contents"');
    expect(react).toContain('textDecoration: "none"');
  });

  it("puts both page files in a React project with the same hrefs that work between them", () => {
    const source = site();
    const html = filesOf(exportHtml(source, { format: "html" }));
    const project = filesOf({ files: exportReactProject(source).files });
    expect(project["index.html"]).toBeDefined();
    expect(project["about-us.html"]).toBeDefined();
    const code = project["src/components/Document.tsx"]!;
    for (const href of ["about-us.html#target-heading", "#target-heading", "index.html"]) {
      expect(code).toContain(`href: ${JSON.stringify(href)}`);
    }
    expect(html["index.html"]).toContain("about-us.html#target-heading");
    expect(code).toContain('id: "target-heading"');
    expect(code).toContain('display: "contents"');
    expect(code).toContain('className: "lh-node lh-kind-frame lh-id-to-about lh-site-link"');
    expect(code).toContain('href: "about-us.html"');
    expect(project["vite.config.ts"]).toContain('"index.html"');
    expect(project["vite.config.ts"]).toContain('"about-us.html"');
    expect(project["src/styles.css"]).toContain(".lh-document");
    expect(project["src/styles.css"]).not.toContain("outline: none");
  });

  it("adds the hidden new-tab phrase and target in HTML, Tailwind and React", () => {
    const source = documentOf([{ id: "p1", name: "Home", nodes: [
      text("nt", "New tab", { link: { to: "https://example.com/x", new_tab: true } }),
    ] }]);
    for (const [label, page] of [
      ["html", filesOf(exportHtml(source, { format: "html" }))["index.html"]!],
      ["tailwind", filesOf(exportTailwind(source))["index.html"]!],
      ["react", allOf(exportReact(source, { format: "react" }))],
      ["project", filesOf({ files: exportReactProject(source).files })["src/components/Document.tsx"]!],
    ] as const) {
      expect(page, label).toContain(" (opens in a new tab)");
      expect(page, label).toMatch(label === "html" || label === "tailwind" ? /target="_blank" rel="noopener"/ : /target: "_blank", rel: "noopener"/);
    }
  });
});
