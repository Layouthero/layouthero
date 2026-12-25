// @vitest-environment jsdom
// Links of a text (`text.runs.1`) over the picture of a frame in Play.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { TextLinkOverlay } from "./TextLinkOverlay.tsx";
import { distinctTextLinks, pageHasTextLinks, textLinksInFrame } from "./textLinks.ts";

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
    const link = { url: "https://example.org/terms", x: 130, y: 70, width: 40, height: 20 };
    const found = textLinksInFrame(page, [box("t", [link]), box("other", [link])], "frame", { x: 100, y: 50 });
    expect(found).toEqual([{ nodeId: "t", url: link.url, x: 30, y: 20, width: 40, height: 20 }]);
  });

  it("leaves out an address core refuses", () => {
    const link = { url: "javascript:alert(1)", x: 0, y: 0, width: 4, height: 4 };
    expect(textLinksInFrame(page, [box("t", [link])], "frame", { x: 0, y: 0 })).toEqual([]);
  });

  it("knows whether a page can have links at all", () => {
    expect(pageHasTextLinks(page)).toBe(true);
    expect(pageHasTextLinks({ ...page, nodes: [node("frame", "frame", null), node("t", "text", "frame", { characters: "a" })] })).toBe(false);
    expect(pageHasTextLinks({ ...page, nodes: [node("i", "instance", null)] })).toBe(true);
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
    expect(anchor.style.left).toBe("10%");
    expect(anchor.style.top).toBe("10%");
    expect(anchor.style.width).toBe("20%");
    expect(anchor.style.height).toBe("20%");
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
    expect(anchors[0]!.style.width).toBe("15%");
  });
});
