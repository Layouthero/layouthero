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
const { copyPicture, copySvg } = await import("./copyPicture.ts");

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

describe("V5-F14 copy as SVG", () => {
  const svg = (more: Partial<Extract<PictureRunResult, { ok: true }>> = {}): PictureRunResult => ({ ...(done as Extract<PictureRunResult, { ok: true }>), bytes: new TextEncoder().encode("<svg/>"), fileName: "Card.svg", mimeType: "image/svg+xml", ...more });
  const clipboard = () => {
    const text: Promise<Blob>[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: vi.fn(async ([item]: [{ items: Record<string, Promise<Blob>> }]) => {
          text.push(item.items["text/plain"]!);
          await item.items["text/plain"];
        }),
      },
    });
    return text;
  };

  it("hands the clipboard the code as text inside the press", async () => {
    const written = clipboard();
    result = svg();
    const outcome = copySvg(input);
    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(await outcome).toEqual({ ok: true, message: "Copied Card as SVG code." });
    expect(await (await written[0]!).text()).toBe("<svg/>");
    expect(asked).toMatchObject([{ request: { format: "svg", svg: { text: "outlines" }, outside: true } }]);
  });

  it("says how many parts are not shapes in it", async () => {
    clipboard();
    result = svg({ losses: [{ layer: "a", name: "Card", what: "blur", picture: true }] });
    expect(await copySvg(input)).toEqual({ ok: true, message: "Copied Card as SVG code. 1 part is not there as shapes; export as SVG to see which." });
  });

  it("says how many layers went when there are several", async () => {
    clipboard();
    result = svg();
    const layerIds = [input.layerIds[0]!, "b", "c"];
    expect(await copySvg({ ...input, layerIds })).toEqual({ ok: true, message: "Copied 3 layers as SVG code." });
    setLocale("pl");
    expect(await copySvg({ ...input, layerIds })).toEqual({ ok: true, message: "Skopiowano 3 warstwy jako kod SVG." });
  });

  it("names the hidden layers it left out", async () => {
    clipboard();
    result = svg({ hidden: ["Old note", "Draft"] });
    expect(await copySvg(input)).toEqual({ ok: true, message: "Copied Card as SVG code. Left out, because hidden: Old note, Draft." });
  });

  it("does not count a part that is there as shapes among those that are not", async () => {
    clipboard();
    result = svg({ losses: [{ layer: "a", name: "Card", what: "place not measured", picture: false, shapes: true }] });
    expect(await copySvg(input)).toEqual({ ok: true, message: "Copied Card as SVG code." });
  });

  it("copies the text alone where a picture cannot go on the clipboard", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("ClipboardItem", undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    result = svg();
    expect(await copySvg(input)).toEqual({ ok: true, message: "Copied Card as SVG code." });
    expect(writeText).toHaveBeenCalledWith("<svg/>");
  });

  it("leaves private layers out of the code and names them, as Copy as PNG does", async () => {
    const text = clipboard();
    result = svg();
    const [open, secret] = [layer("rect", "Card", [0, 0, 100, 50]), { ...layer("rect", "Salaries", [0, 60, 100, 50]), semantic_role: "private" }];
    const document = documentOf("Shop", [[open, secret]]);
    const layerIds = document.manifest.pages[0]!.nodes.map((node) => node.id.value);
    const outcome = await copySvg({ ...input, document, layerIds });
    expect(outcome).toEqual({ ok: true, message: "Copied Card as SVG code. Left out, because private or confidential: Salaries." });
    await text[0];
    const sent = asked[0] as { document: typeof document; request: { source: { layer_ids: string[] } } };
    expect(JSON.stringify(sent.document)).not.toContain("Salaries");
    expect(sent.request.source.layer_ids).toEqual([layerIds[0]]);
  });

  it("copies nothing when every chosen layer is private", async () => {
    clipboard();
    result = svg();
    const document = documentOf("Shop", [[{ ...layer("rect", "Salaries", [0, 0, 100, 50]), semantic_role: "confidential" }]]);
    const outcome = await copySvg({ ...input, document, layerIds: [document.manifest.pages[0]!.nodes[0]!.id.value] });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("Salaries");
    expect(asked).toEqual([]);
  });

  it("names the hidden layers and the ones that could not be drawn", async () => {
    clipboard();
    result = svg({ hidden: ["Old note"], leftOut: ["Title"] });
    const outcome = await copySvg({ ...input, layerIds: [input.layerIds[0]!, "b"] });
    expect(outcome).toEqual({ ok: true, message: "Copied Card as SVG code. Left out, because hidden: Old note. Missing from this picture, because it could not be drawn: Title." });
  });
});
