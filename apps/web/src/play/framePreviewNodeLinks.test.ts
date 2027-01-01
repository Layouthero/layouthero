import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { allRectsFromBoxes, documentHasNodeLink, layoutBoxesNeeded } from "./framePreview.ts";

function node(id: string, kind: Node["kind"], parent: string | null, extra: Record<string, unknown> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
    ...extra,
  } as unknown as Node;
}

const pageOf = (nodes: Node[], extra: Record<string, unknown> = {}): Page =>
  ({ id: parseId("p1"), name: "Page", nodes, ordered_root_ids: nodes.map((n) => n.id), ...extra }) as unknown as Page;

const docOf = (pages: Page[], components: unknown[] = []): Document =>
  ({ manifest: { format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", pages, active_branch: null, revision: 1 }, tokens: [], components }) as unknown as Document;

const box = (id: string, x: number, y: number) => ({ id, x, y, width: 10, height: 10, painted: true }) as never;

describe("documentHasNodeLink", () => {
  it("is false for a project with no link at all", () => {
    expect(documentHasNodeLink(docOf([pageOf([node("f", "frame", null), node("b", "rect", "f")])]))).toBe(false);
  });
  it("is false for address and page links only", () => {
    const page = pageOf([node("f", "frame", null), node("a", "rect", "f", { link: { to: "https://example.com" } }), node("p", "rect", "f", { link: { to: "page:p1" } })]);
    expect(documentHasNodeLink(docOf([page]))).toBe(false);
  });
  it("is true for a layer link to a layer, a text run link, and an override link", () => {
    const layer = pageOf([node("f", "frame", null), node("a", "rect", "f", { link: { to: "node:target" } })]);
    expect(documentHasNodeLink(docOf([layer]))).toBe(true);
    const run = pageOf([node("f", "frame", null), node("t", "text", "f", { text: { characters: "go", runs: [{ start: 0, end: 2, link: "node:target" }] } })]);
    expect(documentHasNodeLink(docOf([run]))).toBe(true);
    const override = pageOf([node("f", "frame", null), node("i", "instance", "f", { overrides: { "inner.link": { to: "node:target" } } })]);
    expect(documentHasNodeLink(docOf([override]))).toBe(true);
  });
  it("is true for a link only inside a component", () => {
    const component = { id: parseId("c1"), name: "Card", root_node_id: parseId("root"), nodes: [node("root", "frame", null, { link: { to: "node:inner" } }), node("inner", "rect", "root")] };
    expect(documentHasNodeLink(docOf([pageOf([node("f", "frame", null)])], [component]))).toBe(true);
  });
  it("does not mistake an address that mentions node: later on for a layer link", () => {
    const page = pageOf([node("f", "frame", null), node("a", "rect", "f", { link: { to: "https://example.com/node:thing" } })]);
    expect(documentHasNodeLink(docOf([page]))).toBe(false);
  });
});

describe("layoutBoxesNeeded", () => {
  it("is false when nothing needs a laid-out box", () => {
    const page = pageOf([node("f", "frame", null), node("b", "rect", "f")]);
    expect(layoutBoxesNeeded(docOf([page]), page)).toBe(false);
  });
  it("is true for prototype links, text links, layer links and node: links", () => {
    const proto = pageOf([node("f", "frame", null)], { prototype: { links: [{ id: parseId("l1"), source_node_id: parseId("f"), target_frame_id: parseId("f"), trigger: "click" }], start_frame_id: parseId("f") } });
    expect(layoutBoxesNeeded(docOf([proto]), proto)).toBe(true);
    const text = pageOf([node("f", "frame", null), node("t", "text", "f", { text: { characters: "go", runs: [{ start: 0, end: 2, link: "https://example.com" }] } })]);
    expect(layoutBoxesNeeded(docOf([text]), text)).toBe(true);
    const layer = pageOf([node("f", "frame", null), node("a", "rect", "f", { link: { to: "page:p1" } })]);
    expect(layoutBoxesNeeded(docOf([layer]), layer)).toBe(true);
  });
});

describe("allRectsFromBoxes", () => {
  it("reads each box once through one index, skipping layers outside the frame", () => {
    const page = pageOf([
      node("f", "frame", null),
      node("in", "rect", "f"),
      node("out", "rect", null),
    ]);
    const rects = allRectsFromBoxes(new Map([["in", box("in", 110, 120)], ["out", box("out", 5, 5)]]), page, "f", { x: 100, y: 100 });
    expect(rects).toEqual({ in: { x: 10, y: 20, width: 10, height: 10 } });
  });
});
