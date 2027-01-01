// Point 4: a link inside a link or a button is written without <a> and reported once.
import { describe, expect, it } from "vitest";
import { fromJson, parseId, toJson, type Document, type ElementSettings, type Node, type Page } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: over.component_ref ?? null,
  overrides: over.overrides ?? {}, semantic_role: over.semantic_role ?? null, ...over,
});

const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as Node["text"] });

function documentOf(nodes: Node[], components: Document["components"] = []): Document {
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-nested"), project_id: parseId("proj-nested"), title: "Nested",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: [{ id: parseId("p1"), name: "Home", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id) }] as unknown as Page[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "text.runs.1", "export.reading.1"],
    },
    tokens: [], components,
  } as unknown as Document));
}

const files = (result: { files: Array<{ path: string; content: string }> }) =>
  Object.fromEntries(result.files.map((file) => [file.path, file.content]));
const all = (result: { files: Array<{ path: string; content: string }> }) => result.files.map((file) => file.content).join("\n");

function nestedSite(): Document {
  const card: Document["components"] = [{
    id: parseId("card-comp"), name: "Card", root_node_id: parseId("tpl"), overrides_whitelist: [],
    nodes: [layer("tpl", { name: "Card", link: { to: "https://example.com/inner" } })],
  }];
  const nodes: Node[] = [
    layer("board", { name: "Board", children: [parseId("outer"), parseId("button"), parseId("wrap"), parseId("run-holder")] }),
    // A linked layer under a linked layer: only the outer link is written.
    layer("outer", { name: "Outer", link: { to: "https://example.com/outer" }, parent_id: parseId("board"), children: [parseId("inner"), parseId("inner-head")] }),
    layer("inner", { name: "Inner", link: { to: "https://example.com/inner-layer" }, parent_id: parseId("outer") }),
    text("inner-head", "Inner heading", { element: { tag: "h2" } as ElementSettings, link: { to: "https://example.com/inner-head" }, parent_id: parseId("outer") }),
    // A button element: nothing inside it becomes an anchor.
    layer("button", { name: "Button", element: { tag: "button" } as ElementSettings, parent_id: parseId("board"), children: [parseId("in-button")] }),
    text("in-button", "In button", { link: { to: "https://example.com/in-button" }, parent_id: parseId("button") }),
    // A linked instance root placed inside a linked frame.
    layer("wrap", { name: "Wrap", link: { to: "https://example.com/wrap" }, parent_id: parseId("board"), children: [parseId("inst")] }),
    layer("inst", { kind: "instance", name: "Instance", component_ref: parseId("card-comp"), parent_id: parseId("wrap") }),
    // A run link inside a layer that itself links.
    text("run-holder", "Read about it", { link: { to: "https://example.com/holder" }, parent_id: parseId("board"), children: [] }),
  ];
  const run = text("run-holder", "Read about it", { link: { to: "https://example.com/holder" }, parent_id: parseId("board"), text: { runs: [{ start: 5, end: 10, link: "https://example.com/run-inner" }] } as Node["text"] });
  nodes[nodes.indexOf(nodes.find((item) => item.id.value === "run-holder")!)] = run;
  return documentOf(nodes, card);
}

describe("point 4: no link inside a link or a button", () => {
  it("writes inner layer links without an anchor and reports each once as SITE_LINK_NESTED", () => {
    const result = exportHtml(nestedSite(), { format: "html" });
    const html = files(result)["index.html"]!;
    const nested = result.diagnostics.filter((item) => item.ruleId === "SITE_LINK_NESTED");
    expect(nested.map((item) => item.nodeId?.value).sort()).toEqual(["in-button", "inner", "inner-head", "inst"]);
    for (const item of nested) {
      expect(item.severity).toBe("warning");
      expect(item.message).not.toMatch(/example\.com/);
    }
    // Outer, wrap and holder links stay; inner links do not appear.
    expect(html.match(/<a /g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).not.toContain("https://example.com/inner-layer");
    expect(html).not.toContain("https://example.com/inner-head");
    expect(html).not.toContain("https://example.com/in-button");
    expect(html).not.toContain("https://example.com/inner\"");
    // A button keeps no anchor at all.
    expect(html.replace(/<[^>]+>/g, "")).toContain("In button");
    expect(html.slice(html.indexOf("<button"), html.indexOf("</button>"))).not.toContain("<a ");
  });

  it("reports a run link inside a linked layer as TEXT_LINK_NESTED and writes its text plain", () => {
    const result = exportHtml(nestedSite(), { format: "html" });
    const html = files(result)["index.html"]!;
    const runNested = result.diagnostics.filter((item) => item.ruleId === "TEXT_LINK_NESTED");
    expect(runNested).toHaveLength(1);
    expect(runNested[0]!.nodeId?.value).toBe("run-holder");
    expect(html).not.toContain("https://example.com/run-inner");
    expect(html.replace(/<[^>]+>/g, "")).toContain("Read about it");
  });

  it("reports the same nested findings once in Tailwind and React", () => {
    const tailwind = exportTailwind(nestedSite());
    expect(tailwind.diagnostics.filter((item) => item.ruleId === "SITE_LINK_NESTED").map((item) => item.nodeId?.value).sort()).toEqual(["in-button", "inner", "inner-head", "inst"]);
    expect(all(tailwind)).not.toContain("https://example.com/inner-layer");
    const react = exportReact(nestedSite(), { format: "react" });
    expect(react.diagnostics.filter((item) => item.ruleId === "SITE_LINK_NESTED").map((item) => item.nodeId?.value).sort()).toEqual(["in-button", "inner", "inner-head", "inst"]);
    expect(all(react)).not.toContain("https://example.com/inner-layer");
    expect(all(react)).not.toContain("https://example.com/in-button");
    expect(all(react)).toContain("https://example.com/outer");
  });
});
