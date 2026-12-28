// V5-F14 with the rule of 0.3.x: a private or confidential layer stays out of a picture unless the person says so.
import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document, PictureSource } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import type { PictureRunResult } from "./exportPicture.ts";

const runs: { document: Document; source: PictureSource; finish: (result: PictureRunResult) => void }[] = [];
vi.mock("./exportRunner.ts", () => ({
  startPicture: (input: { document: Document; request: { source: PictureSource } }) => {
    let finish: (result: PictureRunResult) => void = () => {};
    const promise = new Promise<PictureRunResult>((resolve) => {
      finish = resolve;
    });
    runs.push({ document: input.document, source: input.request.source, finish });
    return { promise, cancel: () => {}, info: { runner: "worker" } };
  },
}));
vi.mock("../support/saveFile.ts", () => ({ saveFile: () => {} }));

const { PictureExportDialog } = await import("./PictureExportDialog.tsx");
const { copyPicture } = await import("./copyPicture.ts");

const sample = documentOf("Shop", [[
  layer("frame", "Screen", [0, 0, 300, 200]),
  layer("rect", "Card", [20, 60, 100, 50], { inside: "Screen" }),
  layer("rect", "Salaries", [160, 60, 100, 50], { inside: "Screen" }),
  layer("rect", "Other", [0, 300, 20, 20]),
]]);
const page = sample.manifest.pages[0]!;
page.nodes.find((node) => node.name === "Salaries")!.semantic_role = "private";
page.export_areas = [{ id: { value: "top" }, name: "Top", rect: { x: 0, y: 0, width: 300, height: 200 } }] as never;
const id = (name: string) => page.nodes.find((node) => node.name === name)!.id.value;
const names = (document: Document) => document.manifest.pages[0]!.nodes.map((node) => node.name);

const settle = async () => act(async () => void (await vi.advanceTimersByTimeAsync(400)));
const open = async (source: PictureSource, includePrivate?: boolean) => {
  render(<PictureExportDialog document={sample} pageId="page-1" source={source} assets={() => []} includePrivate={includePrivate} onClose={() => {}} />);
  await settle();
};
const layers = (...chosen: string[]): PictureSource => ({ kind: "layers", layer_ids: chosen.map(id) });
const include = () => screen.getByRole<HTMLInputElement>("checkbox", { name: "Include them anyway" });

beforeEach(() => {
  vi.useFakeTimers();
  URL.createObjectURL = vi.fn(() => "blob:picture");
  URL.revokeObjectURL = vi.fn();
  localStorage.clear();
  runs.length = 0;
  setLocale("en");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("V5-F14 private layers and the export window", () => {
  it("leaves them out of a frame, says so by name, and takes them when asked", async () => {
    await open(layers("Screen"));
    expect(names(runs.at(-1)!.document)).not.toContain("Salaries");
    const note = screen.getByTestId("private-layers");
    expect(note.textContent).toContain("1 layer marked private or confidential is left out.");
    expect(note.textContent).toContain("Salaries");
    expect(include().checked).toBe(false);
    fireEvent.click(include());
    await settle();
    expect(names(runs.at(-1)!.document)).toContain("Salaries");
  });

  it("leaves them out of an export area", async () => {
    await open({ kind: "area", area_id: "top" });
    expect(names(runs.at(-1)!.document)).not.toContain("Salaries");
  });

  it("draws nothing of a chosen private layer until it is asked for", async () => {
    await open(layers("Salaries"));
    expect(runs).toHaveLength(0);
    expect(screen.getByRole("alert").textContent).toBe("The chosen layers are marked private or confidential, so there is nothing to export.");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Save/ }).disabled).toBe(true);
    fireEvent.click(include());
    await settle();
    expect(runs.at(-1)!.source).toEqual(layers("Salaries"));
  });

  it("draws the rest of a choice that holds a private layer", async () => {
    await open(layers("Card", "Salaries"));
    expect(runs.at(-1)!.source).toEqual(layers("Card"));
  });

  it("starts with them when the list it was opened from includes them", async () => {
    await open(layers("Salaries"), true);
    expect(include().checked).toBe(true);
    expect(names(runs.at(-1)!.document)).toContain("Salaries");
  });

  it("says nothing about private layers that cannot be in the picture", async () => {
    await open(layers("Other"));
    expect(screen.queryByTestId("private-layers")).toBeNull();
  });
});

describe("V5-F14 private layers and Copy as PNG", () => {
  const input = (...chosen: string[]) => ({ document: sample, pageId: "page-1", layerIds: chosen.map(id), assetUrls: {} });
  const done: PictureRunResult = { ok: true, name: "Screen", width: 300, height: 200, scale: 1, bytes: new Uint8Array([1]), fileName: "Screen.png", mimeType: "image/png" };

  beforeEach(() => {
    vi.useRealTimers();
    vi.stubGlobal("ClipboardItem", class {
      constructor(readonly items: Record<string, Promise<Blob>>) {}
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write: vi.fn(async ([item]: [{ items: Record<string, Promise<Blob>> }]) => void (await item.items["image/png"])) },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("copies a frame without them and names what was left out", async () => {
    const outcome = copyPicture(input("Screen"));
    runs.at(-1)!.finish(done);
    expect(names(runs.at(-1)!.document)).not.toContain("Salaries");
    expect(await outcome).toEqual({ ok: true, message: "Copied Screen as PNG, 300 × 200 pixels. Left out, because private or confidential: Salaries." });
  });

  it("does not copy a private layer", async () => {
    expect(await copyPicture(input("Salaries"))).toEqual({ ok: false, message: "Salaries is marked private or confidential, so it was not copied. Export picture can include it." });
    expect(runs).toHaveLength(0);
  });
});
