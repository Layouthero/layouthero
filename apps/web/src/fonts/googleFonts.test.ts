// V5-E02: the list of Google Fonts and the one request the app makes for a file of it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { FONT_LIMITS } from "@layouthero/core";
import { translate } from "../i18n/index.ts";
import { resetOutboundGateForTests } from "../secrets/outboundGate.ts";
import {
  downloadGoogleFont,
  googleFontUrl,
  googleFontsAgreed,
  loadGoogleFonts,
  searchFamilies,
  setGoogleFontsAgreed,
} from "./googleFonts.ts";

const COMMIT = "0123456789012345678901234567890123456789";
const PATH = "ofl/roboto/Roboto[wdth,wght].ttf";

const answer = (body: BodyInit, init?: ResponseInit) => {
  const fetching = vi.fn<typeof fetch>(async () => new Response(body, init));
  vi.stubGlobal("fetch", fetching);
  return fetching;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetOutboundGateForTests();
});

describe("the shipped list of Google Fonts", () => {
  it("names one commit, and every file of it with where it stands", async () => {
    const list = await loadGoogleFonts();
    expect(list.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(list.families.length).toBeGreaterThan(1500);
    const lato = list.families.find((family) => family.name === "Lato")!;
    expect(lato).toMatchObject({ category: "sans-serif", license: "OFL-1.1", variable: false });
    expect(lato.faces).toContainEqual({ weight: 700, italic: false, file: "Lato-Bold.ttf", path: "ofl/lato/Lato-Bold.ttf" });
    const inconsolata = list.families.find((family) => family.name === "Inconsolata")!;
    expect(inconsolata).toMatchObject({ variable: true, weightRange: [200, 900] });
    // A variable family without a weight axis has no weights to offer.
    expect(list.families.some((family) => family.variable && !family.weightRange)).toBe(true);
    // Every path is one the document keeps.
    expect(list.families.every((family) => family.faces.every((face) => face.path.length <= 200 && !face.path.includes("..")))).toBe(true);
  });

  it("finds by a part of the name, those that begin with it first", async () => {
    const { families } = await loadGoogleFonts();
    const names = searchFamilies(families, " roboto ", "").map((family) => family.name);
    expect(names[0]).toBe("Roboto");
    expect(names).toContain("Roboto Slab");
    expect(searchFamilies(families, "roboto", "monospace").map((family) => family.name)).toEqual(["Roboto Mono"]);
    expect(searchFamilies(families, "no such family", "")).toEqual([]);
  });

  it("asks one host, at the commit of the list", () => {
    expect(googleFontUrl(COMMIT, PATH)).toBe(
      `https://raw.githubusercontent.com/google/fonts/${COMMIT}/ofl/roboto/Roboto%5Bwdth%2Cwght%5D.ttf`,
    );
  });
});

describe("the download of a file", () => {
  it("makes no request before the person allowed it", async () => {
    const fetching = answer(new Uint8Array(4));
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "not_agreed" });
    expect(fetching).not.toHaveBeenCalled();
  });

  it("sends nothing of the person with the request, and stops being allowed when turned off", async () => {
    const fetching = answer(new Uint8Array([1, 2, 3]));
    setGoogleFontsAgreed(true);
    expect(googleFontsAgreed()).toBe(true);
    const got = await downloadGoogleFont(COMMIT, PATH);
    expect(got).toEqual({ ok: true, bytes: new Uint8Array([1, 2, 3]) });
    expect(fetching).toHaveBeenCalledWith(
      googleFontUrl(COMMIT, PATH),
      expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" }),
    );
    setGoogleFontsAgreed(false);
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "not_agreed" });
    expect(fetching).toHaveBeenCalledTimes(1);
  });

  it("says offline without asking", async () => {
    const fetching = answer(new Uint8Array(4));
    setGoogleFontsAgreed(true);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "offline" });
    expect(fetching).not.toHaveBeenCalled();
  });

  it("refuses a file that is longer than a font file may be, said or not", async () => {
    setGoogleFontsAgreed(true);
    answer(new Uint8Array(4), { headers: { "content-length": String(FONT_LIMITS.maxFileBytes + 1) } });
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "too_large" });
    answer(new Uint8Array(FONT_LIMITS.maxFileBytes + 1));
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "too_large" });
  });

  it("says that the host limits the downloads, not that the connection is broken", async () => {
    setGoogleFontsAgreed(true);
    answer("429: Too Many Requests", { status: 429 });
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "busy" });
  });

  it("says that the source is busy when its server fails, and to try again", async () => {
    setGoogleFontsAgreed(true);
    for (const status of [500, 502, 503, 504]) {
      answer("server error", { status });
      expect(await downloadGoogleFont(COMMIT, PATH), String(status)).toEqual({ ok: false, reason: "busy" });
    }
    expect(translate("en", "fonts.google.err.busy")).toMatch(/is busy.*try again in a while/i);
    expect(translate("pl", "fonts.google.err.busy")).toMatch(/jest zajęty.*spróbuj ponownie za chwilę/i);
  });

  it("says that the file did not come for an error answer and for a broken connection", async () => {
    setGoogleFontsAgreed(true);
    answer("not found", { status: 404 });
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "failed" });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("network"))));
    expect(await downloadGoogleFont(COMMIT, PATH)).toEqual({ ok: false, reason: "failed" });
  });
});
