// @vitest-environment jsdom
// Links of a text (`text.runs.1`) over the picture of a frame in Play.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseId, type Component, type Document, type Node, type Page } from "@layouthero/core";
import { LayerLinkOverlay } from "./LayerLinkOverlay.tsx";
import { TextLinkOverlay } from "./TextLinkOverlay.tsx";
import { distinctTextLinks, layerLinksInFrame, pageHasLayerLinks, pageHasTextLinks, textLinksInFrame, touchRect } from "./textLinks.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

afterEach(cleanup);

const node = (id: string, kind: Node["kind"], parent: string | null, text?: unknown): Node =>
  ({ id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], text: text ?? null }) as unknown as Node;

const linked = { characters: "Read the terms", runs: [{ start: 9, end: 14, link: "https://example.org/terms" }] };
const page = {
  id: parseId("p"),
  nodes: [node("frame", "frame", null), node("t", "text", "frame", linked), node("other", "text", null, linked)],
} as unknown as Page;

const box = (id: string, links: unknown[]) => ({ id, x: 0, y: 0, width: 1, height: 1, painted: true, links }) as never;

describe("textLinksInFrame", () => {
  it("takes the links of the layers of the frame, from the corner of the frame", () => {
    const doc = documentOf("Site", [
      [layer("frame", "frame", [0, 0, 360, 480]), layer("text", "t", [16, 16, 328, 40], { inside: "frame", text: { characters: "Read the terms", font_size: 16, font_id: "pinned", runs: [{ start: 9, end: 14, link: "https://example.org/terms" }] } })],
    ]);
    const link = { url: "https://example.org/terms", x: 130, y: 70, width: 40, height: 20 };
    const found = textLinksInFrame(doc, doc.manifest.pages[0]!, [box("t", [link]), box("other", [link])], "frame", { x: 100, y: 50 });
    expect(found).toEqual([{ nodeId: "t", url: link.url, name: "terms", x: 30, y: 20, width: 40, height: 20, destination: { kind: "address", url: link.url } }]);
  });

  it("leaves out an address core refuses", () => {
    const link = { url: "javascript:alert(1)", x: 0, y: 0, width: 4, height: 4 };
    expect(textLinksInFrame({} as Document, page, [box("t", [link])], "frame", { x: 0, y: 0 })).toEqual([]);
  });

  it("resolves a run link to a page or a layer, with the words of the run", () => {
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("text", "docs", [16, 64, 328, 24], { inside: "home", ...words("Read the docs now"), text: { characters: "Read the docs now", font_size: 16, font_id: "pinned", runs: [{ start: 5, end: 9, link: "page:page-2" }] } })],
      [layer("frame", "landing", [0, 0, 360, 480])],
    ]);
    const found = textLinksInFrame(doc, doc.manifest.pages[0]!, [box("docs", [{ url: "page:page-2", x: 50, y: 64, width: 30, height: 19 }])], "home", { x: 0, y: 0 });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ nodeId: "docs", name: "the ", destination: { kind: "frame", frameId: "landing" } });
  });

  it("names a link by its words after an emoji: run offsets count characters, not UTF-16 units", () => {
    const characters = "👍👍 Read the docs";
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("text", "docs", [16, 64, 328, 24], { inside: "home", text: { characters, font_size: 16, font_id: "pinned", runs: [{ start: 12, end: 16, link: "https://example.org/x" }] } })],
    ]);
    const found = textLinksInFrame(doc, doc.manifest.pages[0]!, [box("docs", [{ url: "https://example.org/x", x: 50, y: 64, width: 30, height: 19 }])], "home", { x: 0, y: 0 });
    expect(found[0]).toMatchObject({ name: "docs" });
  });

  it("leaves out a text with a prototype link: the prototype link wins", () => {
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("text", "docs", [16, 64, 328, 24], { inside: "home", text: { characters: "Read the docs", font_size: 16, font_id: "pinned", runs: [{ start: 5, end: 9, link: "https://example.org/x" }] } })],
    ]);
    doc.manifest.pages[0]!.prototype = { links: [{ id: parseId("p1"), source_node_id: parseId("docs"), target_frame_id: parseId("home"), trigger: "click" }], start_frame_id: parseId("home") } as never;
    expect(textLinksInFrame(doc, doc.manifest.pages[0]!, [box("docs", [{ url: "https://example.org/x", x: 50, y: 64, width: 30, height: 19 }])], "home", { x: 0, y: 0 })).toEqual([]);
  });

  it("keeps link_new_tab of an address run", () => {
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("text", "docs", [16, 64, 328, 24], { inside: "home", text: { characters: "Read the docs", font_size: 16, font_id: "pinned", runs: [{ start: 5, end: 9, link: "https://example.org/x", link_new_tab: true as const }, { start: 10, end: 14, link: "https://example.org/y" }] } })],
    ]);
    const found = textLinksInFrame(doc, doc.manifest.pages[0]!, [box("docs", [{ url: "https://example.org/x", x: 50, y: 64, width: 30, height: 19 }, { url: "https://example.org/y", x: 100, y: 64, width: 30, height: 19 }])], "home", { x: 0, y: 0 });
    expect(found.map((entry) => [entry.url, entry.newTab])).toEqual([["https://example.org/x", true], ["https://example.org/y", undefined]]);
  });

  it("knows whether a page can have links at all", () => {
    expect(pageHasTextLinks(page)).toBe(true);
    expect(pageHasTextLinks({ ...page, nodes: [node("frame", "frame", null), node("t", "text", "frame", { characters: "a" })] })).toBe(false);
    expect(pageHasTextLinks({ ...page, nodes: [node("i", "instance", null)] })).toBe(true);
  });
});

describe("layerLinksInFrame", () => {
  const boxFor = (id: string, x: number, y: number, width: number, height: number, rotation?: number) =>
    ({ id, x, y, width, height, painted: true, ...(rotation ? { rotation } : {}) }) as never;

  const site = () =>
    documentOf("Site", [
      [
        layer("frame", "home", [0, 0, 360, 480], { rgb: [255, 255, 255] }),
        layer("rect", "button", [40, 300, 200, 60], { inside: "home", link: { to: "https://example.org/terms" } }),
        layer("text", "docs", [16, 64, 328, 24], { inside: "home", ...words("Read the docs"), link: { to: "page:page-2" } }),
        layer("rect", "hidden", [40, 400, 200, 60], { inside: "home", visible: false, link: { to: "page:page-2" } }),
        layer("rect", "proto", [40, 100, 200, 60], { inside: "home", link: { to: "page:page-2" } }),
      ],
      [layer("frame", "landing", [0, 0, 360, 480], { rgb: [10, 160, 60] })],
    ]);

  const boxes = () => [
    boxFor("button", 40, 300, 200, 60),
    boxFor("docs", 16, 64, 328, 24),
    boxFor("hidden", 40, 400, 200, 60),
    boxFor("proto", 40, 100, 200, 60),
  ];

  it("takes the links of the layers of the frame, from the corner of the frame", () => {
    const doc = site();
    const found = layerLinksInFrame(doc, doc.manifest.pages[0]!, boxes(), "home", { x: 0, y: 0 });
    expect(found.map((entry) => [entry.nodeId, entry.url])).toEqual([
      ["docs", "page:page-2"],
      ["proto", "page:page-2"],
      ["button", "https://example.org/terms"],
    ]);
    expect(found[0]).toMatchObject({ name: "Read the docs", destination: { kind: "frame", frameId: "landing" } });
    expect(found[2]).toMatchObject({ destination: { kind: "address", url: "https://example.org/terms" } });
  });

  it("keeps the turn of a turned layer", () => {
    const doc = site();
    const found = layerLinksInFrame(doc, doc.manifest.pages[0]!, [boxFor("button", 40, 300, 200, 60, 15)], "home", { x: 0, y: 0 });
    expect(found[0]).toMatchObject({ rotation: 15 });
  });

  it("leaves out a layer with a prototype link: the prototype link wins", () => {
    const doc = site();
    doc.manifest.pages[0]!.prototype = { links: [{ id: parseId("p1"), source_node_id: parseId("proto"), target_frame_id: parseId("landing"), trigger: "click" }], start_frame_id: parseId("home") } as never;
    const found = layerLinksInFrame(doc, doc.manifest.pages[0]!, boxes(), "home", { x: 0, y: 0 });
    expect(found.map((entry) => entry.nodeId)).not.toContain("proto");
  });

  it("shows a link of a layer inside a component through its instance", () => {
    const btn = layer("rect", "card-btn", [20, 20, 120, 40], { inside: "card", rgb: [10, 160, 60], link: { to: "page:page-2" } });
    const root = layer("frame", "card", [0, 0, 200, 100], { rgb: [255, 255, 255] });
    root.children = [btn.id];
    btn.parent_id = root.id;
    const component: Component = { id: parseId("card-component"), name: "Card", root_node_id: root.id, nodes: [root, btn], overrides_whitelist: ["card-btn.link"] };
    const doc = documentOf("Cards", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("instance", "card-inst", [16, 220, 200, 100], { inside: "home", component_ref: parseId("card-component") })],
      [layer("frame", "landing", [0, 0, 360, 480])],
    ], [component]);
    const drawn = { ...(boxFor("card-inst", 16, 220, 200, 100) as object), innerLinks: [{ layer: "card-btn", url: "page:page-2", name: "card-btn", x: 36, y: 240, width: 120, height: 40 }] } as never;
    const found = layerLinksInFrame(doc, doc.manifest.pages[0]!, [drawn], "home", { x: 0, y: 0 });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ nodeId: "card-inst", layerId: "card-btn", x: 36, y: 240, width: 120, height: 40 });
  });

  it("cuts the link of a layer to what the frame around it shows", () => {
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("frame", "window", [20, 20, 100, 100], { inside: "home" }), layer("rect", "wide", [80, 0, 80, 40], { inside: "window", link: { to: "page:page-2" } }), layer("rect", "out", [200, 0, 40, 40], { inside: "window", link: { to: "page:page-2" } })],
      [layer("frame", "landing", [0, 0, 360, 480])],
    ]);
    const boxes = [boxFor("home", 0, 0, 360, 480), boxFor("window", 20, 20, 100, 100), boxFor("wide", 100, 20, 80, 40), boxFor("out", 220, 20, 40, 40)];
    const found = layerLinksInFrame(doc, doc.manifest.pages[0]!, boxes, "home", { x: 0, y: 0 });
    expect(found.map(({ nodeId, x, y, width, height }) => [nodeId, x, y, width, height])).toEqual([["wide", 100, 20, 20, 40]]);
  });

  it("shows one link for an instance with its own: the component root's address does not stand beside it", () => {
    const root = layer("frame", "card", [0, 0, 200, 100], { rgb: [255, 255, 255], link: { to: "https://example.org/a" } });
    const component: Component = { id: parseId("card-component"), name: "Card", root_node_id: root.id, nodes: [root], overrides_whitelist: ["card.link"] };
    const make = (own: Record<string, unknown>) =>
      documentOf("Cards", [
        [layer("frame", "home", [0, 0, 360, 480]), layer("instance", "card-inst", [16, 220, 200, 100], { inside: "home", component_ref: parseId("card-component"), ...own })],
        [layer("frame", "landing", [0, 0, 360, 480])],
      ], [component]);
    const box = [boxFor("card-inst", 16, 220, 200, 100)];
    const urls = (doc: ReturnType<typeof make>) => layerLinksInFrame(doc, doc.manifest.pages[0]!, box, "home", { x: 0, y: 0 }).map((entry) => entry.url);
    expect(urls(make({ link: { to: "https://example.org/b" } }))).toEqual(["https://example.org/b"]);
    expect(urls(make({}))).toEqual(["https://example.org/a"]);
    expect(urls(make({ link: null }))).toEqual([]);
  });

  it("knows whether a page can have layer links at all", () => {
    const doc = site();
    expect(pageHasLayerLinks(doc, doc.manifest.pages[0]!)).toBe(true);
    expect(pageHasLayerLinks(doc, doc.manifest.pages[1]!)).toBe(false);
  });
});

describe("reading order and touch area", () => {
  it("gives a small link a 44 px touch area, centred on the link", () => {
    expect(touchRect({ x: 50, y: 30, width: 20, height: 10 }, 200, 100)).toEqual({ x: 38, y: 13, width: 44, height: 44 });
    expect(touchRect({ x: 0, y: 0, width: 20, height: 10 }, 200, 100)).toEqual({ x: 0, y: 0, width: 44, height: 44 });
    expect(touchRect({ x: 40, y: 300, width: 200, height: 60 }, 360, 480)).toEqual({ x: 40, y: 300, width: 200, height: 60 });
  });

  it("lists layer links in reading order", () => {
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("rect", "lower", [40, 300, 200, 60], { inside: "home", link: { to: "page:page-2" } }), layer("rect", "upper", [40, 40, 200, 60], { inside: "home", link: { to: "page:page-2" } })],
      [layer("frame", "landing", [0, 0, 360, 480])],
    ]);
    const found = layerLinksInFrame(doc, doc.manifest.pages[0]!, [{ id: "lower", x: 40, y: 300, width: 200, height: 60, painted: true } as never, { id: "upper", x: 40, y: 40, width: 200, height: 60, painted: true } as never], "home", { x: 0, y: 0 });
    expect(found.map((entry) => entry.nodeId)).toEqual(["upper", "lower"]);
  });

  it("names a layer link with the words of the layer and where it leads, without ids", () => {
    render(<LayerLinkOverlay links={[{ nodeId: "docs", layerId: "docs", name: "Read the guide", url: "page:page-2", x: 16, y: 64, width: 328, height: 24, destination: { kind: "frame", frameId: "landing", targetNodeId: undefined, targetName: "Landing" } }]} frameWidth={360} frameHeight={480} frameId="home" onFollow={vi.fn()} />);
    const label = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(label).toContain("Read the guide");
    expect(label).toContain("Landing");
    expect(label).not.toContain("page-2");
    expect(label).not.toContain("docs");
  });

  it("expands a small layer link to the touch area", () => {
    render(<LayerLinkOverlay links={[{ nodeId: "tiny", layerId: "tiny", name: "tiny", url: "https://example.org/x", x: 50, y: 30, width: 20, height: 10, destination: { kind: "address", url: "https://example.org/x" } }]} frameWidth={200} frameHeight={100} frameId="home" onFollow={vi.fn()} />);
    const anchor = screen.getByRole("link");
    expect(anchor.style.width).toBe("22%");
    expect(anchor.style.height).toBe("44%");
    expect(anchor.style.left).toBe("19%");
    expect(anchor.style.top).toBe("13%");
  });
});

describe("broken site links", () => {
  it("resolves a target that is gone to none, for a layer link and a run link", () => {
    const doc = documentOf("Site", [
      [layer("frame", "home", [0, 0, 360, 480]), layer("rect", "button", [40, 300, 200, 60], { inside: "home", link: { to: "page:gone" } }), layer("text", "docs", [16, 64, 328, 24], { inside: "home", text: { characters: "Read the docs", font_size: 16, font_id: "pinned", runs: [{ start: 5, end: 9, link: "node:gone" }] } })],
    ]);
    const layerLinks = layerLinksInFrame(doc, doc.manifest.pages[0]!, [{ id: "button", x: 40, y: 300, width: 200, height: 60, painted: true } as never], "home", { x: 0, y: 0 });
    expect(layerLinks[0]).toMatchObject({ destination: { kind: "none" } });
    const textLinks = textLinksInFrame(doc, doc.manifest.pages[0]!, [box("docs", [{ url: "node:gone", x: 50, y: 64, width: 30, height: 19 }])], "home", { x: 0, y: 0 });
    expect(textLinks[0]).toMatchObject({ destination: { kind: "none" } });
  });

  it("shows a broken layer link like a blocked hotspot and does nothing on click", () => {
    const onFollow = vi.fn();
    render(<LayerLinkOverlay links={[{ nodeId: "button", layerId: "button", name: "button", url: "page:gone", x: 40, y: 300, width: 200, height: 60, destination: { kind: "none", reason: "page-gone" } }]} frameWidth={360} frameHeight={480} frameId="home" onFollow={onFollow} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // The button says it as its name, and the sentence stands beside it, inside the frame.
    expect(button.getAttribute("aria-label")).toMatch(/no longer in the project|nie ma w projekcie/);
    expect(document.querySelector(".lh-play-note-text")?.textContent).toMatch(/no longer in the project|nie ma w projekcie/);
    button.click();
    expect(onFollow).not.toHaveBeenCalled();
  });

  it("shows a broken run link the same way", () => {
    render(<TextLinkOverlay links={[{ nodeId: "t", url: "page:gone", name: "docs", x: 20, y: 10, width: 40, height: 20, destination: { kind: "none", reason: "page-gone" } }]} frameWidth={200} frameHeight={100} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // The button says it as its name, and the sentence stands beside it, inside the frame.
    expect(button.getAttribute("aria-label")).toMatch(/no longer in the project|nie ma w projekcie/);
    expect(document.querySelector(".lh-play-note-text")?.textContent).toMatch(/no longer in the project|nie ma w projekcie/);
  });
});

describe("LayerLinkOverlay", () => {
  it("puts the link that is drawn later on top, for layers and for words", () => {
    const paint: Record<string, number> = { first: 7, second: 3 };
    const at = { x: 0, y: 0, width: 80, height: 60, destination: { kind: "address" as const, url: "https://example.org/a" } };
    const link = (nodeId: string) => ({ ...at, nodeId, layerId: nodeId, name: nodeId, url: `https://example.org/${nodeId}` });
    const size = { frameWidth: 200, frameHeight: 100, frameId: "home", onFollow: vi.fn(), paintOrderOf: (id: string) => paint[id]! };
    const { container } = render(<><LayerLinkOverlay links={[link("first"), link("second")]} {...size} /><TextLinkOverlay links={[link("first"), link("second")]} {...size} /></>);
    expect([...container.querySelectorAll("a")].map((element) => element.style.zIndex)).toEqual(["7", "3", "7", "3"]);
  });

  it("opens an address in a new tab and follows an internal link", () => {
    const { unmount } = render(
      <LayerLinkOverlay
        links={[
          { nodeId: "button", layerId: "button", name: "button", url: "https://example.org/terms", x: 40, y: 300, width: 200, height: 60, destination: { kind: "address", url: "https://example.org/terms" } },
          { nodeId: "docs", layerId: "docs", name: "docs", url: "page:page-2", x: 16, y: 64, width: 328, height: 24, destination: { kind: "frame", frameId: "landing", targetNodeId: undefined, targetName: "landing" } },
        ]}
        frameWidth={360}
        frameHeight={480}
        onFollow={vi.fn()}
      />,
    );
    const anchor = screen.getByRole("link");
    expect(anchor.getAttribute("href")).toBe("https://example.org/terms");
    expect(anchor.getAttribute("target")).toBe("_blank");
    expect(anchor.getAttribute("rel")).toBe("noopener noreferrer");
    const internal = screen.getByRole("button");
    expect(internal.style.left).toBe("4.444444444444445%");
    unmount();
  });
});

describe("distinctTextLinks", () => {
  it("counts a link over two lines once and one outside the frame not at all", () => {
    const link = { nodeId: "t", url: "https://example.org/terms", x: 20, y: 10, width: 40, height: 20 };
    const found = distinctTextLinks([link, { ...link, x: 0, y: 30 }, { ...link, nodeId: "u" }, { ...link, nodeId: "v", x: 200 }], 200, 100);
    expect(found.map((item) => item.nodeId)).toEqual(["t", "u"]);
  });
});

describe("TextLinkOverlay", () => {
  const show = (links: Parameters<typeof TextLinkOverlay>[0]["links"]) =>
    render(<TextLinkOverlay links={links} frameWidth={200} frameHeight={100} />);
  const link = { nodeId: "t", url: "https://example.org/terms", x: 20, y: 10, width: 40, height: 20 };

  it("lays a real link over the letters, which opens in a new tab", () => {
    show([link]);
    const anchor = screen.getByRole("link");
    expect(anchor.getAttribute("href")).toBe(link.url);
    expect(anchor.getAttribute("target")).toBe("_blank");
    expect(anchor.getAttribute("rel")).toBe("noopener noreferrer");
    expect(anchor.getAttribute("aria-label")).toContain(link.url);
    // Expanded to the 44 px touch area, centred on the letters.
    expect(anchor.style.left).toBe("9%");
    expect(anchor.style.top).toBe("0%");
    expect(anchor.style.width).toBe("22%");
    expect(anchor.style.height).toBe("44%");
  });

  it("follows a page link inside Play instead of writing it as an address", () => {
    const onFollow = vi.fn();
    render(<TextLinkOverlay links={[{ ...link, url: "page:page-2", destination: { kind: "frame", frameId: "landing", targetNodeId: undefined, targetName: "landing" }, name: "docs" }]} frameWidth={200} frameHeight={100} onFollow={onFollow} />);
    expect(document.querySelectorAll("a")).toHaveLength(0);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-label")).toContain("landing");
    button.click();
    expect(onFollow).toHaveBeenCalledTimes(1);
  });

  it("is one stop for the keyboard when the link is on two lines", () => {
    show([link, { ...link, x: 0, y: 30 }]);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(document.querySelectorAll("a")).toHaveLength(2);
    expect(document.querySelectorAll("a")[1]!.tabIndex).toBe(-1);
  });

  it("cuts a link to the frame and leaves out one outside it", () => {
    show([{ ...link, x: -10 }, { ...link, url: "https://example.org/out", x: 300 }]);
    const anchors = document.querySelectorAll("a");
    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.style.width).toBe("22%");
  });
});
