import { describe, expect, it } from "vitest";
import { formatRuns, normalizeRuns, runsError, textFormatError } from "./textRuns";

describe("link_new_tab on a text run", () => {
  it("keeps a new tab beside an address link", () => {
    expect(runsError([{ start: 0, end: 3, link: "https://example.com", link_new_tab: true }], "abc")).toBeNull();
    expect(formatRuns("abc", [], 0, 3, { link: "https://example.com", link_new_tab: true })).toEqual([
      { start: 0, end: 3, link: "https://example.com", link_new_tab: true },
    ]);
  });

  it("refuses a new tab beside a page or a node link, or with no link", () => {
    expect(runsError([{ start: 0, end: 3, link: "page:page-1", link_new_tab: true }], "abc")).toContain("link_new_tab");
    expect(runsError([{ start: 0, end: 3, link_new_tab: true }], "abc")).toContain("link_new_tab");
    expect(runsError([{ start: 0, end: 3, link: "https://example.com", link_new_tab: false }], "abc")).toContain("link_new_tab");
    expect(textFormatError({ link: "node:frame-1", link_new_tab: true })).toContain("link_new_tab");
  });

  it("takes the new tab away when the link is taken away", () => {
    const runs = [{ start: 0, end: 3, link: "https://example.com", link_new_tab: true as const }];
    expect(formatRuns("abc", runs, 0, 3, { link: null })).toEqual([]);
    expect(formatRuns("abc", runs, 0, 3, { link_new_tab: null })).toEqual([
      { start: 0, end: 3, link: "https://example.com" },
    ]);
  });

  it("joins runs that become equal", () => {
    expect(normalizeRuns([
      { start: 0, end: 2, link: "https://example.com" },
      { start: 2, end: 4, link: "https://example.com", link_new_tab: true },
    ])).toHaveLength(2);
    expect(normalizeRuns([
      { start: 0, end: 2, link: "https://example.com", link_new_tab: true },
      { start: 2, end: 4, link: "https://example.com", link_new_tab: true },
    ])).toEqual([{ start: 0, end: 4, link: "https://example.com", link_new_tab: true }]);
  });
});
