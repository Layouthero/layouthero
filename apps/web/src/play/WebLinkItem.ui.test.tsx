// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n/index.ts";
import { collectPlayWebLinks } from "./webLinks.ts";
import { WebLinkItem, webLinkLabel } from "./WebLinkItem.tsx";

afterEach(cleanup);

const wrap = (node: React.ReactNode) => { setLocale("en"); return render(node); };

describe("WebLinkItem", () => {
  it("an address is an anchor in a new tab, with the address as its words", () => {
    wrap(<WebLinkItem name="Terms" destination={{ kind: "address", url: "https://example.org/terms" }} onFollow={vi.fn()} />);
    const anchor = screen.getByRole("link", { name: /Terms: link to https:\/\/example\.org\/terms, opens in a new tab/ });
    expect(anchor.getAttribute("href")).toBe("https://example.org/terms");
    expect(anchor.getAttribute("target")).toBe("_blank");
    expect(anchor.textContent).toBe("https://example.org/terms");
  });

  it("a page and a layer link are buttons that follow, named as over the picture", () => {
    const onFollow = vi.fn();
    wrap(<WebLinkItem name="Docs" destination={{ kind: "frame", frameId: "second", targetName: "Second" }} fromFrameId="home" onFollow={onFollow} />);
    fireEvent.click(screen.getByRole("button", { name: "Docs: go to page Second" }));
    expect(onFollow).toHaveBeenCalledWith({ kind: "frame", frameId: "second", targetName: "Second" }, "home", expect.any(HTMLElement));
    wrap(<WebLinkItem name="Docs" destination={{ kind: "frame", frameId: "second", targetNodeId: "deep", targetName: "Deep" }} onFollow={onFollow} />);
    expect(screen.getByRole("button", { name: "Docs: go to layer Deep" })).toBeTruthy();
  });

  it("a broken link says so and does nothing", () => {
    const onFollow = vi.fn();
    wrap(<WebLinkItem name="Gone" destination={{ kind: "none", reason: "page-gone" }} onFollow={onFollow} />);
    const button = screen.getByRole("button", { name: /no longer in the project/ });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(onFollow).not.toHaveBeenCalled();
  });

  it("the label helper is the one words function for list and overlay", () => {
    expect(webLinkLabel("Terms", { kind: "address", url: "https://example.org/terms" })).toBe("Terms: link to https://example.org/terms, opens in a new tab");
    expect(webLinkLabel("Docs", { kind: "frame", frameId: "f", targetName: "Second" })).toBe("Docs: go to page Second");
    expect(webLinkLabel("Docs", { kind: "frame", frameId: "f", targetNodeId: "x", targetName: "Deep" })).toBe("Docs: go to layer Deep");
    expect(webLinkLabel("Gone", { kind: "none", reason: "layer-gone" })).toBe("This link leads to a page or a layer that is no longer in the project.");
  });
});

describe("collectPlayWebLinks", () => {
  it("merges text and layer links once, in reading order, with their destinations", () => {
    const text = [{ nodeId: "t", url: "page:p2", name: "docs", x: 10, y: 50, width: 20, height: 10, destination: { kind: "frame" as const, frameId: "second", targetName: "Second" } }];
    const layer = [{ nodeId: "b", layerId: "b", url: "https://example.org", name: "Button", x: 10, y: 10, width: 20, height: 10, destination: { kind: "address" as const, url: "https://example.org" } }];
    const out = collectPlayWebLinks(text as never, layer as never, 400, 400);
    expect(out.map((entry) => [entry.nodeId, entry.url])).toEqual([["b", "https://example.org"], ["t", "page:p2"]]);
    expect(out[1]).toMatchObject({ destination: { kind: "frame", frameId: "second" } });
  });

  it("drops links outside the frame and repeats", () => {
    const text = [
      { nodeId: "t", url: "https://example.org", name: "x", x: 500, y: 0, width: 10, height: 10 },
      { nodeId: "t", url: "https://example.org", name: "x", x: 0, y: 0, width: 10, height: 10 },
      { nodeId: "t", url: "https://example.org", name: "x", x: 0, y: 20, width: 10, height: 10 },
    ];
    expect(collectPlayWebLinks(text as never, [] as never, 400, 400)).toHaveLength(1);
  });
});
