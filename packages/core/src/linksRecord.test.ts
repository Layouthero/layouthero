// The record of a link as a file holds it: both cores take and refuse the same ones (`links-record-cases.json`,
// which `links.rs` runs too).
import { describe, expect, it } from "vitest";
import { fromJson } from "./index";
import { parseLinkTarget } from "./links";
import shared from "./__fixtures__/links-record-cases.json";

const fileWith = (field: string, value: unknown): string => {
  const document = JSON.parse(JSON.stringify(shared.document));
  const node = document.manifest.pages[0].nodes[0];
  if (field === "link") node.link = value;
  else node.text.runs = value;
  return JSON.stringify(document);
};

describe("a link record in a file", () => {
  it.each(shared.cases)("$name", ({ field, value, ok }) => {
    const read = () => fromJson(fileWith(field, value));
    if (ok) expect(read).not.toThrow();
    else expect(read).toThrow();
  });

  it("compares a scheme in ASCII only", () => {
    expect(parseLinkTarget("http\u017f://example.com").ok).toBe(false);
  });
});
