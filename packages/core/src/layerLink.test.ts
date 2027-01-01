import { describe, expect, it } from "vitest";
import { layerLinkError, normalizedLayerLink } from "./links";

describe("a link on a layer", () => {
  it.each([
    [{ to: "https://example.com" }, null],
    [{ to: "https://example.com", new_tab: true }, null],
    [{ to: "page:page-1" }, null],
    [{ to: "node:frame-1" }, null],
    [{ to: "https://example.com", new_tab: false }, "node probe.link.new_tab is only true"],
    [{ to: "page:page-1", new_tab: true }, "node probe.link.new_tab is only for an address"],
    [{ to: "node:frame-1", new_tab: true }, "node probe.link.new_tab is only for an address"],
    [{ to: "https://example.com", extra: 1 }, "node probe.link.extra is not a key of a link"],
    [{}, "node probe.link.to is not a link target"],
    [{ to: "javascript:alert(1)" }, "node probe.link.to starts with http://, https://, mailto: or tel:, page: or node:"],
    [{ to: "page:" }, "node probe.link.to needs an id for a page or a layer"],
  ])("judges %o as %s", (value, expected) => {
    expect(layerLinkError(value, "node probe")).toBe(expected);
  });

  it("refuses a link that is not an object", () => {
    expect(layerLinkError("https://example.com", "node probe")).toBe("node probe.link must be an object");
  });

  it("writes only what is set", () => {
    expect(normalizedLayerLink({ to: "https://example.com" })).toEqual({ to: "https://example.com" });
    expect(normalizedLayerLink({ to: "https://example.com", new_tab: true })).toEqual({ to: "https://example.com", new_tab: true });
    expect(normalizedLayerLink(null)).toBeUndefined();
    expect(normalizedLayerLink(undefined)).toBeUndefined();
  });
});
