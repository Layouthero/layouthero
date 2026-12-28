// V5-F14: what a person reads when a picture cannot be made holds no raw text of the engine and no id.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPictureRequest, type PictureRequest } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { exportPicture } from "./exportPicture.ts";

const design = documentOf("Words", [[layer("rect", "Card", [0, 0, 10, 10], { rgb: [1, 2, 3] })]]);
const request = (ids: string[]): PictureRequest => {
  const read = readPictureRequest({ page_id: "page-1", source: { kind: "layers", layer_ids: ids } });
  if (!read.ok) throw new Error(read.message);
  return read.request;
};
const broken = new Proxy({}, { get: (_, name) => (name === "then" ? undefined : () => { throw new Error("PROJECTION_FAILED at node-4f2a"); }) }) as RustRenderer;
const message = async (ids: string[], renderer: RustRenderer) => {
  const result = await exportPicture({ document: design, request: request(ids), assets: [] }, { renderer, encoders: async () => { throw new Error("none"); } });
  return result.ok ? "made" : result.message;
};

beforeEach(() => setLocale("en"));
afterEach(() => setLocale("en"));

describe("V5-F14 words of a refused picture", () => {
  it("gives no text of a failure of the engine", async () => {
    expect(await message(["Card"], broken)).toBe("The picture could not be made.");
    setLocale("pl");
    expect(await message(["Card"], broken)).toBe("Nie udało się utworzyć obrazu.");
  });

  it("names no layer by its id when a chosen layer is gone from the page", async () => {
    expect(await message(["node-4f2a"], {} as RustRenderer)).toBe("What you chose is no longer on this page.");
    setLocale("pl");
    expect(await message(["node-4f2a"], {} as RustRenderer)).toBe("Wybranego elementu nie ma już na tej stronie.");
  });
});
