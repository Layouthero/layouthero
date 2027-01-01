// The one resolver of site links (`links.site.1`): targets to hrefs, anchors by layer name, and reasons.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type Page } from "@layouthero/core";
import cases from "../../core/src/__fixtures__/links-site-export-cases.json";
import { buildSiteLinks } from "./siteLinks";

const node = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: over.component_ref ?? null,
  overrides: over.overrides ?? {}, semantic_role: over.semantic_role ?? null, ...over,
});

function doc(pages: Array<{ id: string; name: string; nodes: Node[] }>, over: Partial<Document["manifest"]> = {}, components: Document["components"] = []): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes,
        ordered_root_ids: page.nodes.filter((item) => !item.parent_id).map((item) => item.id),
      })) as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1"], ...over,
    },
    tokens: [], components,
  } as unknown as Document));
}

/** A page from the shared cases: flat layers with optional parent, visibility and privacy. */
function anchorDocument(documentId: string, layers: Array<{ id: string; name: string; parent?: string; visible?: boolean; private?: boolean }>): Document {
  const children = new Map<string, string[]>();
  for (const layer of layers) children.set(layer.parent ?? "", [...(children.get(layer.parent ?? "") ?? []), layer.id]);
  const nodes = layers.map((layer) =>
    node(layer.id, {
      name: layer.name,
      parent_id: layer.parent ? parseId(layer.parent) : null,
      children: (children.get(layer.id) ?? []).map((id) => parseId(id)),
      visible: layer.visible !== false,
      semantic_role: layer.private ? "private" : null,
    }),
  );
  return doc([{ id: "p1", name: "Home", nodes }], { document_id: parseId(documentId) });
}

function site(): Document {
  const nodes: Node[] = [
    node("hero", { children: [parseId("menu-1"), parseId("menu-2")] }),
    node("menu-1", { name: "Menu", parent_id: parseId("hero") }),
    node("menu-2", { name: "Menu", parent_id: parseId("hero") }),
    node("gone", { name: "Gone", visible: false, children: [parseId("gone-child")] }),
    node("gone-child", { name: "Gone child", parent_id: parseId("gone") }),
    node("secret", { name: "Private target name", semantic_role: "private" }),
    node("card", { kind: "instance", component_ref: parseId("card-comp") }),
  ];
  const template = node("tpl", { name: "Template layer" });
  const about = [node("about-head", { name: "About" })];
  return doc(
    [{ id: "p1", name: "Home", nodes }, { id: "p2", name: "O nas", nodes: about }, { id: "p3", name: "O nas", nodes: [] }],
    {},
    [{ id: parseId("card-comp"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: [], nodes: [template] }],
  );
}

describe("anchors by layer name", () => {
  for (const item of cases.anchors) {
    it(item.name, () => {
      const links = buildSiteLinks(anchorDocument(item.documentId, item.layers));
      for (const [id, anchor] of Object.entries(item.anchors)) expect(links.anchorFor(id), id).toBe(anchor);
      for (const layer of item.layers) {
        if (!(layer.id in item.anchors)) expect(links.targetAnchor(layer.id), layer.id).toBeUndefined();
      }
    });
  }

  it("writes an id only on a layer that something in the export links to", () => {
    const text = {
      characters: "Read about", font_size: 16, font_id: "inter-regular-4.0",
      runs: [{ start: 5, end: 10, link: "node:menu-2" }],
    };
    const nodes = [
      node("hero", { children: [parseId("menu-1"), parseId("menu-2"), parseId("text")] }),
      node("menu-1", { name: "Menu", parent_id: parseId("hero") }),
      node("menu-2", { name: "Menu", parent_id: parseId("hero") }),
      node("text", { kind: "text", name: "Text", parent_id: parseId("hero"), text: text as Node["text"] }),
    ];
    const links = buildSiteLinks(doc([{ id: "p1", name: "Home", nodes }]));
    expect(links.targetAnchor("menu-2")).toBe("menu-2");
    expect(links.targetAnchor("menu-1")).toBeUndefined();
    expect(links.targetAnchor("hero")).toBeUndefined();
  });
});

describe("resolving a target from the pages being written", () => {
  it("writes the page names with suffixes for equal names", () => {
    const links = buildSiteLinks(site());
    expect(links.pages.map((page) => [page.id, page.slug])).toEqual([["p1", "index"], ["p2", "o-nas"], ["p3", "o-nas-2"]]);
    expect(links.resolve("page:p3", "p1")).toMatchObject({ ok: true, href: "o-nas-2.html" });
  });

  for (const item of cases.resolver) {
    it(item.name, () => {
      const result = buildSiteLinks(site()).resolve(item.target, item.from);
      expect(result).toMatchObject(item.result);
    });
  }

  it("never gives the id or name of a private target", () => {
    const links = buildSiteLinks(site());
    const result = links.resolve("node:secret", "p1");
    expect(result).toEqual({ ok: false, reason: "node-private", privateTarget: true });
    expect(JSON.stringify(result)).not.toMatch(/secret|Private target name|private-target-name/);
  });
});
