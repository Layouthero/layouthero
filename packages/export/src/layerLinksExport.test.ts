// Layer links (`links.site.1`): the layer itself becomes an <a>, or keeps its tag around one; point 2.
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
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0" } as Node["text"] });

function documentOf(pages: Array<{ id: string; name: string; nodes: Node[] }>, components: Document["components"] = []): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-site"), project_id: parseId("proj-site"), title: "Site",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes,
        ordered_root_ids: page.nodes.filter((item) => !item.parent_id).map((item) => item.id),
      })) as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1"],
    },
    tokens: [], components,
  } as unknown as Document));
}

interface Written { name: string; attributes: Record<string, string>; children: Written[] }

function read(markup: string): Written[] {
  const top: Written = { name: "", attributes: {}, children: [] };
  const open = [top];
  for (const [, close, name, attributes] of markup.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    if (close) {
      open.pop();
      continue;
    }
    const element: Written = {
      name: name!,
      attributes: Object.fromEntries([...attributes!.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map((found) => [found[1]!, found[2] ?? ""])),
      children: [],
    };
    open.at(-1)!.children.push(element);
    if (name !== "br") open.push(element);
  }
  return top.children;
}

const files = (result: { files: Array<{ path: string; content: string }> }) =>
  Object.fromEntries(result.files.map((file) => [file.path, file.content]));

function bodyOf(page: string): Written[] {
  const markup = page.slice(page.indexOf("<body>") + 6, page.indexOf("</body>"));
  const roots = read(markup);
  const flat: Written[] = [];
  const walk = (items: Written[]) => items.forEach((item) => (flat.push(item), walk(item.children)));
  walk(roots);
  return flat;
}
const hasClass = (item: Written, name: string) => (item.attributes.class ?? "").split(" ").includes(name);
const layers = (page: string, id: string) => bodyOf(page).filter((item) => hasClass(item, `lh-id-${id}`));

function linkedSite(extra: Node[] = []): Document {
  const card: Document["components"] = [{
    id: parseId("card-comp"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: ["tpl.link"],
    nodes: [layer("tpl", { name: "Card", children: [] })],
  }];
  const nodes: Node[] = [
    layer("board", { name: "Board", children: [parseId("box"), parseId("badge"), parseId("span-link"), parseId("btn"), parseId("a-tag"), parseId("photo"), parseId("shape"), parseId("label"), parseId("head"), parseId("para"), parseId("nav"), parseId("list"), parseId("inst"), parseId("inst-own"), parseId("missing-frame"), parseId("private-holder"), ...extra.map((item) => item.id)] }),
    layer("box", { name: "Box", link: { to: "page:p2" }, parent_id: parseId("board") }),
    layer("badge", { name: "Badge", element: { tag: "div" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    text("span-link", "Spanned", { element: { tag: "span" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    text("btn", "Buy", { element: { tag: "button" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    text("a-tag", "Already a link", { element: { tag: "a" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    layer("photo", { kind: "image", name: "Photo", link: { to: "page:p2" }, parent_id: parseId("board") }),
    layer("shape", { kind: "rect", name: "Shape", link: { to: "page:p2" }, parent_id: parseId("board") }),
    text("label", "Read about", { link: { to: "page:p2" }, parent_id: parseId("board") }),
    text("head", "Heading", { element: { tag: "h2" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    text("para", "Paragraph", { element: { tag: "p" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    layer("nav", { name: "Navigation", element: { tag: "nav" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("board") }),
    layer("list", { name: "List", element: { tag: "ul" } as ElementSettings, parent_id: parseId("board"), children: [parseId("item")] }),
    layer("item", { name: "Item", element: { tag: "li" } as ElementSettings, link: { to: "page:p2" }, parent_id: parseId("list") }),
    layer("inst", { kind: "instance", name: "Instance", component_ref: parseId("card-comp"), overrides: { "tpl.link": { to: "page:p2" } }, parent_id: parseId("board") }),
    layer("inst-own", { kind: "instance", name: "Own instance", component_ref: parseId("card-comp"), link: { to: "page:p2" }, parent_id: parseId("board") }),
    layer("missing-frame", { name: "Gone holder", link: { to: "node:gone" }, parent_id: parseId("board") }),
    layer("private-holder", { name: "Private holder", link: { to: "node:secret" }, parent_id: parseId("board") }),
    layer("gone", { name: "Gone away", visible: false, parent_id: parseId("board") }),
    layer("secret", { name: "Private target name", semantic_role: "private", parent_id: parseId("board") }),
    ...extra,
  ];
  const about = [layer("about-board", { name: "About board", link: { to: "page:p1" } })];
  return documentOf([{ id: "p1", name: "Home", nodes }, { id: "p2", name: "O nas", nodes: about }, { id: "p3", name: "O nas", nodes: [] }], card);
}

describe("point 2: layer links in HTML", () => {
  it("writes a layer with no tag or div, span, button, a as an <a> itself", () => {
    const page = files(exportHtml(linkedSite(), { format: "html" }))["index.html"]!;
    for (const id of ["box", "badge", "span-link", "btn", "a-tag", "photo", "shape", "label"]) {
      const found = layers(page, id);
      expect(found, id).toHaveLength(1);
      expect(found[0]!.name, id).toBe("a");
      expect(found[0]!.attributes.href, id).toBe("o-nas.html");
      expect(hasClass(found[0]!, "lh-site-link"), id).toBe(true);
    }
    // A button that links looks like a link.
    expect(page).not.toContain("<button");
  });

  it("keeps h2, p, nav and li around an <a> that takes the layer's classes and box; the outer element has display: contents", () => {
    const page = files(exportHtml(linkedSite(), { format: "html" }))["index.html"]!;
    for (const [id, tag] of [["head", "h2"], ["para", "p"], ["nav", "nav"], ["item", "li"]] as const) {
      const found = layers(page, id);
      expect(found, id).toHaveLength(1);
      expect(found[0]!.name, id).toBe("a");
      expect(found[0]!.attributes.href, id).toBe("o-nas.html");
      const trees = read(page.slice(page.indexOf("<body>") + 6, page.indexOf("</body>")));
      const outer: Written[] = [];
      const scan = (items: Written[]) => items.forEach((item) => { if (item.name === tag && item.children.some((child) => hasClass(child, `lh-id-${id}`))) outer.push(item); scan(item.children); });
      scan(trees);
      expect(outer, id).toHaveLength(1);
      expect(outer[0]!.attributes.style).toContain("display:contents");
      expect(hasClass(found[0]!, `lh-${id}`), id).toBe(true);
      expect(hasClass(found[0]!, "lh-node"), id).toBe(true);
    }
    // Colour, underline and font of the browser are reset; the hand cursor and the focus ring stay.
    expect(page).toContain(":where(a.lh-site-link)");
    expect(page).toMatch(/text-decoration: none/);
    expect(page).not.toMatch(/cursor:\s*inherit/);
    expect(page).not.toMatch(/outline:\s*none/);
  });

  it("works through a component instance, by its override and by the instance's own link", () => {
    const page = files(exportHtml(linkedSite(), { format: "html" }))["index.html"]!;
    for (const id of ["inst", "inst-own"]) {
      const found = layers(page, id);
      expect(found, id).toHaveLength(1);
      expect(found[0]!.name, id).toBe("a");
      expect(found[0]!.attributes.href, id).toBe("o-nas.html");
    }
  });

  it("writes a layer link whose target is not in the export without an <a> and reports the holder once", () => {
    const result = exportHtml(linkedSite(), { format: "html" });
    const page = files(result)["index.html"]!;
    for (const id of ["missing-frame", "private-holder"]) {
      const found = layers(page, id);
      expect(found, id).toHaveLength(1);
      expect(found[0]!.name, id).toBe("div");
      expect(found[0]!.attributes.href, id).toBeUndefined();
    }
    const missing = result.diagnostics.filter((item) => item.ruleId === "SITE_LINK_TARGET_MISSING");
    expect(missing.map((item) => item.nodeId?.value).sort()).toEqual(["missing-frame", "private-holder"]);
    expect(missing.find((item) => item.nodeId?.value === "missing-frame")!.message).toContain("missing-frame");
    expect(missing.find((item) => item.nodeId?.value === "private-holder")!.message).not.toMatch(/secret|Private target name|private-target-name/);
  });
});

describe("point 2: layer links in Tailwind and React", () => {
  it("Tailwind writes the same anchors and resets", () => {
    const page = files(exportTailwind(linkedSite()))["index.html"]!;
    expect(layers(page, "box")[0]!.name).toBe("a");
    expect(layers(page, "head")[0]!.name).toBe("a");
    const trees = read(page.slice(page.indexOf("<body>") + 6, page.indexOf("</body>")));
    const outer: Written[] = [];
    const scan = (items: Written[]) => items.forEach((item) => { if (item.name === "h2" && item.children.some((child) => hasClass(child, "lh-id-head"))) outer.push(item); scan(item.children); });
    scan(trees);
    expect(outer).toHaveLength(1);
    expect(outer[0]!.attributes.style).toContain("display:contents");
    expect(files(exportTailwind(linkedSite()))["tailwind.css"]).toContain(":where(a.lh-site-link)");
  });

  it("React and the React project write the same hrefs, classes and reset", () => {
    const react = files(exportReact(linkedSite(), { format: "react" }))["Document-doc-site.tsx"]!;
    expect(react).toContain('href: "o-nas.html"');
    expect(react).toContain("lh-site-link");
    expect(react).toContain("display: \"contents\"");
    expect(react).toContain('textDecoration: "none"');
    const project = files({ files: exportReactProject(linkedSite()).files } as never)["src/components/Document.tsx"]!;
    expect(project).toContain('href: "o-nas.html"');
    expect(project).toContain("lh-site-link");
  });
});

describe("the looks of a linked layer in React", () => {
  const page = (link: { to: string }) =>
    documentOf([{ id: "p", name: "Home", nodes: [
      text("words", "Read more", { paint: { kind: "solid", r: 150, g: 20, b: 20, a: 255 }, link }),
      layer("box", { link, geometry: { x: 0, y: 60, width: 200, height: 40, rotation: 0 } }),
    ] }]);
  const code = () => files(exportReact(page({ to: "https://example.com/" }), { format: "react" }))["Document-doc-site.tsx"]!;
  const style = (id: string) => new RegExp(`lh-id-${id} lh-site-link", style: (\\{[^}]*\\})`).exec(code())![1]!;

  it("keeps the colour of the layer", () => {
    expect(style("words")).toContain('color: "rgb(150,20,20)"');
    expect(style("words")).not.toContain('color: "inherit"');
  });

  it("takes the colour around it where the layer says none", () => {
    expect(style("box")).toContain('color: "inherit"');
    expect(style("box")).toContain('textDecoration: "none"');
  });
});
