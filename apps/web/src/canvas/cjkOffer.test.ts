// V5-E03 (0.3.10): which languages the notice offers for letters no font draws.
import { describe, expect, it } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import { cjkOffer } from "./MissingGlyphNotice.tsx";

const offer = (characters: string) =>
  cjkOffer({ manifest: { document_id: parseId("doc") } } as unknown as Document, { nodeIds: ["t"] } as never, new Map([["t", { owner: "t", characters, language: undefined }]]))?.languages;

describe("the languages a notice offers", () => {
  it("is the one the letters say", () => {
    expect(offer("かな")).toEqual(["ja"]);
    expect(offer("한글")).toEqual(["ko"]);
  });

  it("is both where the letters say neither, or both", () => {
    expect(offer("漢字")).toEqual(["ja", "ko"]);
    expect(offer("かな 한글")).toEqual(["ja", "ko"]);
  });
});
