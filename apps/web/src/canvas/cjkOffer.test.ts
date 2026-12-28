// V5-E03 (0.3.10, Chinese in 0.3.11): which languages the notice offers for letters no font draws.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type TextLanguage } from "@layouthero/core";
import { cjkOffer } from "./MissingGlyphNotice.tsx";

const document = { manifest: { document_id: parseId("doc") } } as unknown as Document;
const layers = (...texts: Array<[string, TextLanguage?]>) => new Map(texts.map(([characters, language], at) => [`t${at}`, { owner: "t0", characters, language }]));
const offer = (characters: string, browser: string[] = ["pl"]) => cjkOffer(document, { nodeIds: ["t0"] } as never, layers([characters]), browser)?.languages;

describe("the languages a notice offers", () => {
  it("is the one the letters say", () => {
    expect(offer("かな")).toEqual(["ja"]);
    expect(offer("한글")).toEqual(["ko"]);
    expect(offer("ㄓㄨˋ")).toEqual(["zh-Hant"]);
  });

  it("is both where the letters say both", () => {
    expect(offer("かな 한글")).toEqual(["ja", "ko"]);
    expect(cjkOffer(document, { nodeIds: ["t0"] } as never, layers(["かな"], ["한글"]), ["pl"])?.languages).toEqual(["ja", "ko"]);
  });

  it("is all four for Han letters, the form of the letters first", () => {
    expect(offer("这是中文")).toEqual(["zh-Hans", "zh-Hant", "ja", "ko"]);
    expect(offer("這是中文")).toEqual(["zh-Hant", "zh-Hans", "ja", "ko"]);
    expect(offer("学校", ["ja"])).toEqual(["zh-Hans", "ja", "zh-Hant", "ko"]);
  });

  it("is all four where nothing decides, the browser's language first", () => {
    expect(offer("直角")).toEqual(["zh-Hans", "zh-Hant", "ja", "ko"]);
    expect(offer("直角", ["en", "ko-KR", "zh-TW"])).toEqual(["ko", "zh-Hant", "zh-Hans", "ja"]);
  });

  it("adds Chinese beside Japanese only for letters Japanese does not write", () => {
    const beside = (other: string) => cjkOffer(document, { nodeIds: ["t0"] } as never, layers(["かな"], [other]), ["pl"])?.languages;
    expect(beside("東京")).toEqual(["ja"]);
    expect(beside("这里")).toEqual(["ja", "zh-Hans"]);
  });
});
