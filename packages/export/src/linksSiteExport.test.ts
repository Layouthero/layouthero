// Site links (`links.site.1`) in the HTML, Tailwind and React exports: point 1, the resolver in every exporter.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type Page } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 400, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: over.semantic_role ?? null, ...over,
});

const text = (id: string, characters: string, runs: Array<Record<string, unknown>>, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", runs } as unknown as Node["text"] });

function documentOf(pages: Array<{ id: string; name: string; nodes: Node[] }>, documentId = "doc-site"): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId(documentId), project_id: parseId("proj-site"), title: "Site",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes,
        ordered_root_ids: page.nodes.filter((item) => !item.parent_id).map((item) => item.id),
      })) as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1"],
    },
    tokens: [], components: [],
  } as unknown as Document));
}

const files = (result: { files: Array<{ path: string; content: string }> }) =>
  Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const all = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");

function twoPageSite(extra: Node[] = []): Document {
  const home = [
    layer("board", { name: "Board", geometry: { x: 0, y: 0, width: 800, height: 1200, rotation: 0 }, children: [parseId("hero"), parseId("links"), parseId("here"), parseId("cross"), parseId("missing"), parseId("leak"), parseId("to-gone"), parseId("to-gone-child"), parseId("secret"), parseId("gone"), parseId("gone-child"), ...extra.map((item) => item.id)] }),
    layer("hero", { name: "Hero", parent_id: parseId("board"), children: [] }),
    text("links", "Read about", [{ start: 5, end: 10, link: "page:p2" }], { parent_id: parseId("board") }),
    text("here", "Jump in", [{ start: 5, end: 7, link: "node:hero" }], { parent_id: parseId("board") }),
    text("cross", "Read more", [{ start: 5, end: 9, link: "node:about-head" }], { parent_id: parseId("board") }),
    text("missing", "Read on", [{ start: 5, end: 7, link: "node:deleted-layer" }], { parent_id: parseId("board") }),
    text("leak", "Go there", [{ start: 3, end: 8, link: "node:secret" }], { parent_id: parseId("board") }),
    text("to-gone", "Hide here", [{ start: 5, end: 9, link: "node:gone" }], { parent_id: parseId("board") }),
    text("to-gone-child", "Hide below", [{ start: 5, end: 10, link: "node:gone-child" }], { parent_id: parseId("board") }),
    layer("secret", { name: "Private target name", semantic_role: "private", parent_id: parseId("board") }),
    layer("gone", { name: "Hidden away", visible: false, parent_id: parseId("board"), children: [parseId("gone-child")] }),
    layer("gone-child", { name: "Gone child", parent_id: parseId("gone") }),
    ...extra,
  ];
  const about = [layer("about-board", { name: "About board", children: [parseId("about-head")] }), layer("about-head", { name: "About", parent_id: parseId("about-board") })];
  return documentOf([{ id: "p1", name: "Home", nodes: home }, { id: "p2", name: "O nas", nodes: about }]);
}

describe("point 1: one resolver in every exporter", () => {
  it("HTML resolves page and layer targets to files and anchors", () => {
    const result = exportHtml(twoPageSite(), { format: "html" });
    const out = files(result);
    const home = out["index.html"]!;
    const about = out["o-nas.html"]!;
    expect(home).toContain('href="o-nas.html"');
    expect(home).toContain('href="#hero"');
    expect(home).toContain('href="o-nas.html#about"');
    expect(home).not.toContain("page:p2");
    expect(home).not.toContain("node:hero");
    expect(home).toMatch(/id="hero"/);
    expect(about).toMatch(/id="about"/);
    expect(home).not.toMatch(/id="links"/);
  });

  it("Tailwind and React write the same hrefs and ids", () => {
    const source = twoPageSite();
    const html = all(exportHtml(source, { format: "html" }));
    const tailwind = all(exportTailwind(source));
    for (const part of ['href="o-nas.html"', 'href="#hero"', 'href="o-nas.html#about"']) {
      expect(html).toContain(part);
      expect(tailwind).toContain(part);
    }
    const react = all(exportReact(source, { format: "react" }));
    for (const href of ["o-nas.html", "#hero", "o-nas.html#about"]) expect(react).toContain(`href: ${JSON.stringify(href)}`);
    expect(react).toContain('id: "hero"');
    expect(react).toContain('id: "about"');
  });

  it("drops a link to a target that is not in this export and names the layer that holds it once", () => {
    for (const result of [exportHtml(twoPageSite(), { format: "html" }), exportTailwind(twoPageSite()), exportReact(twoPageSite(), { format: "react" })]) {
      const out = all(result);
      expect(out).not.toContain("deleted-layer");
      expect(out).not.toContain('href="index.html#secret"');
      expect(out).not.toContain('href="#secret"');
      expect(out).not.toContain("href=\"#gone\"");
      const missing = result.diagnostics.filter((item) => item.ruleId === "SITE_LINK_TARGET_MISSING");
      expect(missing.map((item) => item.nodeId?.value).sort()).toEqual(["leak", "missing", "to-gone", "to-gone-child"]);
      expect(missing.find((item) => item.nodeId?.value === "missing")!.message).toContain("missing");
      expect(missing.find((item) => item.nodeId?.value === "leak")!.message).not.toMatch(/secret|Private target name|private-target-name/);
    }
    const home = files(exportHtml(twoPageSite(), { format: "html" }))["index.html"]!;
    expect(home.replace(/<[^>]+>/g, "")).toContain("Read on");
    expect(home).not.toContain("deleted-layer");
  });

  it("an anchor avoids the page wrapper id and SVG definition ids", () => {
    const source = documentOf(
      [{ id: "p1", name: "Home", nodes: [layer("board", { name: "Board", children: [parseId("hero"), parseId("fx"), parseId("jump"), parseId("to-fx")] }), layer("hero", { name: "Hero", parent_id: parseId("board") }), text("jump", "Go", [{ start: 0, end: 2, link: "node:hero" }], { parent_id: parseId("board") }), layer("fx", { name: "LH FX fx", parent_id: parseId("board") }), text("to-fx", "See", [{ start: 0, end: 2, link: "node:fx" }], { parent_id: parseId("board") })] }],
      "hero",
    );
    const home = files(exportHtml(source, { format: "html" }))["index.html"]!;
    expect(home).toMatch(/id="hero-2"/);
    expect(home).toMatch(/href="#hero-2"/);
    expect(home).toMatch(/id="lh-fx-fx-2"/);
    expect(home).toMatch(/href="#lh-fx-fx-2"/);
  });
});
