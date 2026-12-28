import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import type { PictureRunResult } from "./exportPicture.ts";

let result: PictureRunResult;
const asked: unknown[] = [];
vi.mock("./exportRunner.ts", () => ({
  startPicture: (input: unknown) => {
    asked.push(input);
    return { promise: Promise.resolve(result), cancel: () => {}, info: { runner: "worker" } };
  },
}));
const { copyPicture } = await import("./copyPicture.ts");

const sample = documentOf("Shop", [[layer("rect", "Card", [0, 0, 100, 50])]]);
const input = { document: sample, pageId: "page-1", layerIds: [sample.manifest.pages[0]!.nodes[0]!.id.value], assetUrls: {} };
const done: PictureRunResult = { ok: true, name: "Card", width: 100, height: 50, scale: 1, bytes: new Uint8Array([1, 2, 3]), fileName: "Card.png", mimeType: "image/png" };

const written: Promise<Blob>[] = [];
let refuse = false;

beforeEach(() => {
  result = done;
  refuse = false;
  asked.length = 0;
  written.length = 0;
  setLocale("en");
  vi.stubGlobal("ClipboardItem", class {
    items: Record<string, Promise<Blob>>;
    constructor(items: Record<string, Promise<Blob>>) {
      this.items = items;
    }
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      write: vi.fn(async ([item]: [{ items: Record<string, Promise<Blob>> }]) => {
        written.push(item.items["image/png"]!);
        if (refuse) throw new Error("NotAllowedError");
        await item.items["image/png"];
      }),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("V5-F14 copy as PNG", () => {
  it("asks for the clipboard inside the press and hands it the picture when it is ready", async () => {
    const outcome = copyPicture(input);
    // Safari allows the write only when it starts before anything is waited for.
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(await outcome).toEqual({ ok: true, message: "Copied Card as PNG, 100 × 50 pixels." });
    const blob = await written[0]!;
    expect([blob.type, blob.size]).toEqual(["image/png", 3]);
    expect(asked).toMatchObject([{ request: { format: "png", size: { by: "scale", value: 1 }, background: "transparent", outside: true, frame_fill: true } }]);
  });

  it("says why no picture could be made", async () => {
    result = { ok: false, message: "The layer Card is hidden." };
    expect(await copyPicture(input)).toEqual({ ok: false, message: "The layer Card is hidden." });
  });


  it("says how many layers went when there are several", async () => {
    const layerIds = [input.layerIds[0]!, "b", "c"];
    expect(await copyPicture({ ...input, layerIds })).toEqual({ ok: true, message: "Copied 3 layers as PNG, 100 × 50 pixels." });
  });

  it("names the layers that could not be drawn", async () => {
    result = { ...(done as Extract<PictureRunResult, { ok: true }>), leftOut: ["Title"] };
    expect(await copyPicture(input)).toEqual({ ok: true, message: "Copied Card as PNG, 100 × 50 pixels. Missing from this picture, because it could not be drawn: Title." });
  });

  it("names the hidden layers it left out and counts the others", async () => {
    result = { ...(done as Extract<PictureRunResult, { ok: true }>), hidden: ["Old note"] };
    const layerIds = [input.layerIds[0]!, "b"];
    expect(await copyPicture({ ...input, layerIds })).toEqual({ ok: true, message: "Copied Card as PNG, 100 × 50 pixels. Left out, because hidden: Old note." });
    setLocale("pl");
    expect((await copyPicture({ ...input, layerIds })).message).toContain("Pominięte, bo ukryte: Old note.");
  });
  it("says that the browser did not give the clipboard", async () => {
    refuse = true;
    expect(await copyPicture(input)).toEqual({ ok: false, message: "The browser did not allow copying a picture. Export it as a file instead." });
  });

  it("says so where a picture cannot be copied at all", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    expect(await copyPicture(input)).toEqual({ ok: false, message: "The browser did not allow copying a picture. Export it as a file instead." });
    expect(asked).toEqual([]);
  });
});
