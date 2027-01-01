// @vitest-environment jsdom
// Text from outside brings addresses with it, never a link into this project.
import { describe, expect, it } from "vitest";
import { readStyled } from "./textClipboard.ts";

const data = (entries: Record<string, string>): DataTransfer => ({ getData: (type: string) => entries[type] ?? "" }) as unknown as DataTransfer;

describe("links in pasted text from outside", () => {
  it("takes http, https, mailto and tel, and leaves page: and node: as plain words", () => {
    const html = ['<a href="http://a.example">one</a>', '<a href="https://b.example">two</a>', '<a href="mailto:c@example.com">three</a>', '<a href="tel:+48123">four</a>', '<a href="page:page-1">five</a>', '<a href="node:home">six</a>'].join(" ");
    const read = readStyled(data({ "text/plain": "one two three four five six", "text/html": html }), false)!;
    expect(read.runs.map((run) => run.link)).toEqual(["http://a.example", "https://b.example", "mailto:c@example.com", "tel:+48123"]);
  });
});
