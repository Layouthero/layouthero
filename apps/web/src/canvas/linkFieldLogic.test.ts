import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { addressRefusalKey, describeLinkTarget, filterPlaceTargets, isBrokenTarget, kindOfTarget, linkBadgeFor, linkOrButtonRefusal, nestedRefusal, normalizeLinkAddress, placeTargets } from "./linkFieldLogic.ts";

function node(id: string, kind: Node["kind"], parent: string | null, extra: Record<string, unknown> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
    ...extra,
  } as unknown as Node;
}
const pageOf = (id: string, name: string, nodes: Node[]): Page =>
  ({ id: parseId(id), name, nodes, ordered_root_ids: nodes.map((n) => n.id) }) as unknown as Page;
const docOf = (pages: Page[]): Document =>
  ({ manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", pages, active_branch: null, revision: 1 }, tokens: [], components: [] }) as unknown as Document;

describe("normalizeLinkAddress", () => {
  it("adds https:// to a bare address and keeps schemes", () => {
    expect(normalizeLinkAddress("example.com")).toBe("https://example.com");
    expect(normalizeLinkAddress("  example.com/path?q=1 ")).toBe("https://example.com/path?q=1");
    expect(normalizeLinkAddress("https://example.com")).toBe("https://example.com");
    expect(normalizeLinkAddress("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    expect(normalizeLinkAddress("tel:+48123")).toBe("tel:+48123");
    expect(normalizeLinkAddress("page:p1")).toBe("page:p1");
    expect(normalizeLinkAddress("example .com")).toBe("example .com");
  });
});

describe("addressRefusalKey", () => {
  it("maps core refusal words to readable keys", () => {
    expect(addressRefusalKey("a link needs an address")).toBe("empty");
    expect(addressRefusalKey("a link can have at most 2048 characters")).toBe("tooLong");
    expect(addressRefusalKey("a link cannot have spaces, controls, quotes, angle brackets or a backslash")).toBe("spaces");
    expect(addressRefusalKey("a link starts with http://, https://, mailto: or tel:, page: or node:")).toBe("start");
  });
});

describe("placeTargets and filtering", () => {
  const document = docOf([
    pageOf("p1", "Home", [node("home", "frame", null), node("Hero", "rect", "home")]),
    pageOf("p2", "Pricing", [node("price", "frame", null), node("Card", "rect", "price")]),
  ]);
  it("lists frames and layers with their page", () => {
    expect(placeTargets(document).map((entry) => [entry.id, entry.pageName])).toEqual([
      ["home", "Home"], ["Hero", "Home"], ["price", "Pricing"], ["Card", "Pricing"],
    ]);
  });
  it("filters by name, ignoring case", () => {
    expect(filterPlaceTargets(placeTargets(document), "card").map((entry) => entry.id)).toEqual(["Card"]);
    expect(filterPlaceTargets(placeTargets(document), "")).toHaveLength(4);
  });
});

describe("isBrokenTarget", () => {
  const document = docOf([pageOf("p1", "Home", [node("home", "frame", null)])]);
  it("is true only for a page or layer that is gone", () => {
    expect(isBrokenTarget(document, "page:p1")).toBe(false);
    expect(isBrokenTarget(document, "page:gone")).toBe(true);
    expect(isBrokenTarget(document, "node:home")).toBe(false);
    expect(isBrokenTarget(document, "node:gone")).toBe(true);
    expect(isBrokenTarget(document, "https://example.com")).toBe(false);
    expect(kindOfTarget("node:x")).toBe("node");
  });
});

describe("nested and link-or-button refusals", () => {
  const document = docOf([pageOf("p1", "Home", [
    node("outer", "frame", null, { link: { to: "https://example.com" }, children: [parseId("inner")] }),
    node("inner", "rect", "outer"),
    node("button", "rect", null, { element: { tag: "button" }, children: [parseId("insideButton")] }),
    node("insideButton", "rect", "button"),
  ])]);
  it("names the linked layer around a layer", () => {
    expect(nestedRefusal(document, "inner")).toMatchObject({ otherId: "outer", otherName: "outer" });
    expect(nestedRefusal(document, "outer")).toBeNull();
  });
  it("names a link or button around a layer", () => {
    expect(linkOrButtonRefusal(document, "p1", "insideButton")).toMatchObject({ name: "button" });
    expect(linkOrButtonRefusal(document, "p1", "inner")).toMatchObject({ name: "outer" });
    expect(linkOrButtonRefusal(document, "p1", "outer")).toBeNull();
  });
});

describe("nestedRefusal and linked text", () => {
  const linked = { characters: "Read", runs: [{ start: 0, end: 4, link: "https://example.com/x" }] };
  const document = {
    ...docOf([pageOf("p1", "Home", [
      node("card", "frame", null, { children: [parseId("words")] }),
      node("words", "text", "card", { text: linked }),
      node("inst", "instance", null, { component_ref: parseId("with-words") }),
    ])]),
    components: [{ id: parseId("with-words"), root_node_id: parseId("c-root"), nodes: [node("c-root", "frame", null, { children: [parseId("c-words")] }), node("c-words", "text", "c-root", { text: linked })] }],
  } as unknown as Document;
  it("names the linked text inside, on a layer and on an instance", () => {
    expect(nestedRefusal(document, "card")).toEqual({ otherId: "words", otherName: "words", role: "inner", holder: "link" });
    expect(nestedRefusal(document, "inst")).toEqual({ otherId: "c-words", otherName: "c-words", role: "inner", holder: "link" });
  });
});

describe("describeLinkTarget", () => {
  const document = docOf([
    pageOf("p1", "Home", [node("home", "frame", null), node("Hero", "rect", "home")]),
    pageOf("p2", "Pricing", [node("price", "frame", null)]),
  ]);
  it("names pages and places, never ids", () => {
    expect(describeLinkTarget(document, "page:p2")).toEqual({ kind: "page", name: "Pricing", broken: false });
    expect(describeLinkTarget(document, "node:Hero")).toEqual({ kind: "node", name: "Hero", pageName: "Home", broken: false });
    expect(describeLinkTarget(document, "https://example.com")).toEqual({ kind: "address", url: "https://example.com" });
  });
  it("says a gone target is broken without naming an id", () => {
    expect(describeLinkTarget(document, "page:gone")).toEqual({ kind: "page", name: "", broken: true });
    expect(describeLinkTarget(document, "node:gone")).toEqual({ kind: "node", name: "", pageName: "", broken: true });
  });
});

describe("linkBadgeFor", () => {
  it("shows only a linked layer that is chosen or under the pointer", () => {
    expect(linkBadgeFor("a", ["a"], null, true)).toBe(true);
    expect(linkBadgeFor("a", [], "a", true)).toBe(true);
    expect(linkBadgeFor("a", [], null, true)).toBe(false);
    expect(linkBadgeFor("a", ["a"], null, false)).toBe(false);
    expect(linkBadgeFor("a", ["b"], "b", true)).toBe(false);
  });
});
