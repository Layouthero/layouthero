// Links in the website for different widths: a page, a frame, a layer, and a place that exists at one width only.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type Node, type Page } from "@layouthero/core";
import { exportFittedWebsite } from "./byWidth";
import { checkSite } from "./siteChecks";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 400, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: over.semantic_role ?? null, ...over,
});

const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as unknown as Node["text"] });

function documentOf(pages: Array<{ id: string; name: string; nodes: Node[] }>): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-fit-links"), project_id: parseId("proj-fit-links"), title: "Fit",
      created_at: "2026-12-28T00:00:00.000Z", updated_at: "2026-12-28T00:00:00.000Z",
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes,
        ordered_root_ids: page.nodes.filter((item) => !item.parent_id).map((item) => item.id),
      })) as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1"],
    },
    tokens: [], components: [],
  } as unknown as Document));
}

const frame = (id: string, name: string, x: number, width: number, children: string[]): Node =>
  layer(id, { name, geometry: { x, y: 0, width, height: 800, rotation: 0 }, children: children.map(parseId) });

/** Two pages, two screens on the first, each screen in two widths. Page names differ from screen names. */
function fittedSite(): Document {
  const home: Node[] = [
    frame("land-d", "Landing / Desktop", 0, 1440, ["to-page", "to-frame", "to-layer", "to-desk", "land-prices", "secret"]),
    text("to-page", "About", { name: "To page", parent_id: parseId("land-d"), link: { to: "page:p2" } }),
    text("to-frame", "Shop", { name: "To frame", parent_id: parseId("land-d"), link: { to: "node:shop-d" } }),
    text("to-layer", "Prices", { name: "To layer", parent_id: parseId("land-d"), link: { to: "node:shop-prices" } }),
    text("to-desk", "Here", { name: "To desktop place", parent_id: parseId("land-d"), link: { to: "node:land-prices" } }),
    layer("land-prices", { name: "Landing prices", parent_id: parseId("land-d") }),
    layer("secret", { name: "Private target name", parent_id: parseId("land-d"), semantic_role: "private" }),
    frame("land-m", "Landing / Mobile", 1500, 390, ["to-page-m", "to-desk-m", "to-secret"]),
    text("to-page-m", "About", { name: "To page mobile", parent_id: parseId("land-m"), link: { to: "page:p2" } }),
    text("to-desk-m", "Here", { name: "To desktop from mobile", parent_id: parseId("land-m"), link: { to: "node:land-prices" } }),
    text("to-secret", "Secret", { name: "To private", parent_id: parseId("land-m"), link: { to: "node:secret" } }),
    frame("shop-d", "Shop / Desktop", 2000, 1440, ["shop-prices"]),
    layer("shop-prices", { name: "Shop prices", parent_id: parseId("shop-d") }),
    frame("shop-m", "Shop / Mobile", 3500, 390, ["shop-prices-m"]),
    layer("shop-prices-m", { name: "Shop prices mobile", parent_id: parseId("shop-m") }),
  ];
  const about: Node[] = [
    frame("about-d", "About / Desktop", 0, 1440, ["about-head"]),
    layer("about-head", { name: "About head", parent_id: parseId("about-d") }),
    frame("about-m", "About / Mobile", 1500, 390, ["about-head-m"]),
    layer("about-head-m", { name: "About head mobile", parent_id: parseId("about-m") }),
  ];
  return documentOf([{ id: "p1", name: "Home", nodes: home }, { id: "p2", name: "About us", nodes: about }]);
}

const filesOf = (document: Document) => {
  const site = exportFittedWebsite(document, { format: "html" })!;
  return Object.fromEntries(site.files.filter((file) => file.path.endsWith(".html")).map((file) => [file.path, file.content]));
};

describe("links in the website for different widths", () => {
  it("a link to a page goes to the file of that page's first screen", () => {
    const html = filesOf(fittedSite());
    expect(Object.keys(html).sort()).toEqual(["about-us.html", "index-shop.html", "index.html"]);
    expect(html["index.html"]).toContain('href="about-us.html"');
    expect(html["index.html"]).not.toContain('href="about.html"');
    expect(html["index.html"]).not.toContain("page:p2");
  });

  it("a link to a frame goes to the file of the screen this frame belongs to", () => {
    const html = filesOf(fittedSite());
    expect(html["index.html"]).toMatch(/href="index-shop.html"[^>]*lh-id-to-frame|lh-id-to-frame[^>]*href="index-shop.html"/);
    expect(html["index.html"]).not.toContain("node:shop-d");
    expect(html["index.html"]).not.toContain('href="#shop-desktop"');
  });

  it("a link to a layer goes to the screen's file and the layer's anchor", () => {
    const html = filesOf(fittedSite());
    expect(html["index.html"]).toContain('href="index-shop.html#shop-prices"');
    expect(html["index-shop.html"]).toMatch(/id="shop-prices"/);
    expect(html["index.html"]).not.toContain("node:shop-prices");
  });

  it("a place that exists only at one width still opens that screen, and the site check names the holder", () => {
    const document = fittedSite();
    const html = filesOf(document);
    expect(html["index.html"]).toContain('href="#landing-prices"');
    const findings = checkSite(document).filter((finding) => finding.rule === "LINK_PLACE_ONE_WIDTH");
    expect(findings.map((finding) => finding.layerId).sort()).toEqual(["to-desk", "to-desk-m", "to-layer"]);
    expect(findings.every((finding) => finding.layerName && finding.layerName !== "Landing prices")).toBe(true);
    const privateFindings = checkSite(document).filter((finding) => finding.layerId === "to-secret");
    expect(privateFindings.map((finding) => finding.rule)).toEqual(["LINK_TARGET_PRIVATE"]);
    expect(JSON.stringify(privateFindings)).not.toMatch(/Private target name|private-target-name|node:secret/);
    expect(html["index.html"]).not.toContain("Private target name");
    expect(html["index.html"]).not.toContain("node:secret");
    expect(html["index.html"]).not.toContain('href="#secret"');
  });
});

describe("a target that belongs to no written screen", () => {
  // A rectangle that stands beside the frames is on the page, but the website for different widths writes screens only.
  const site = (): Document => {
    const home: Node[] = [
      frame("land-d", "Landing / Desktop", 0, 1440, ["to-loose", "to-loose-other", "run-loose"]),
      text("to-loose", "Loose", { name: "To loose", parent_id: parseId("land-d"), link: { to: "node:loose" } }),
      text("to-loose-other", "Far", { name: "To loose on the other page", parent_id: parseId("land-d"), link: { to: "node:loose-2" } }),
      text("run-loose", "Loose words", { name: "Run to loose", parent_id: parseId("land-d"), text: { runs: [{ start: 0, end: 5, link: "node:loose" }] } as unknown as Node["text"] }),
      frame("land-m", "Landing / Mobile", 1500, 390, ["to-loose-m"]),
      text("to-loose-m", "Loose", { name: "To loose mobile", parent_id: parseId("land-m"), link: { to: "node:loose" } }),
      layer("loose", { kind: "rect", name: "Loose" }),
    ];
    const about: Node[] = [
      frame("about-d", "About / Desktop", 0, 1440, []),
      frame("about-m", "About / Mobile", 1500, 390, []),
      layer("loose-2", { kind: "rect", name: "Loose two" }),
    ];
    return documentOf([{ id: "p1", name: "Home", nodes: home }, { id: "p2", name: "About us", nodes: about }]);
  };

  it("is written as plain text and reported, not as an anchor or a file that is never written", () => {
    const written = exportFittedWebsite(site(), { format: "html" })!;
    const index = written.files.find((file) => file.path === "index.html")!.content;
    expect(index).not.toContain('href="#loose"');
    expect(index).not.toContain("#loose-two");
    expect(index).not.toMatch(/href="[^"]*\.html#/);
    const reported = written.diagnostics.filter((item) => item.ruleId === "SITE_LINK_TARGET_MISSING").map((item) => item.nodeId?.value).sort();
    expect(reported).toEqual(["run-loose", "to-loose", "to-loose-m", "to-loose-other"]);
  });

  it("is a missing target in the checks of a screen too", () => {
    const found = checkSite(site(), { screen: "Landing" }).filter((item) => item.rule === "LINK_TARGET_MISSING").map((item) => item.layerId).sort();
    expect(found).toEqual(["run-loose", "to-loose", "to-loose-m", "to-loose-other"]);
  });
});
