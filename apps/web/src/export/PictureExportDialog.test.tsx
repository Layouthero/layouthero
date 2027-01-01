import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PictureRequest } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import type { PictureRunResult } from "./exportPicture.ts";

const runs: { request: PictureRequest; finish: (result: PictureRunResult) => void; cancel: ReturnType<typeof vi.fn> }[] = [];
vi.mock("./exportRunner.ts", () => ({
  startPicture: (input: { request: PictureRequest }) => {
    let finish: (result: PictureRunResult) => void = () => {};
    const promise = new Promise<PictureRunResult>((resolve) => {
      finish = resolve;
    });
    const cancel = vi.fn();
    runs.push({ request: input.request, finish, cancel });
    return { promise, cancel, info: { runner: "worker" } };
  },
}));
const saved: string[] = [];
vi.mock("../support/saveFile.ts", () => ({ saveFile: (name: string) => saved.push(name) }));

const { PictureExportDialog } = await import("./PictureExportDialog.tsx");

const sample = documentOf("Shop", [[
  layer("frame", "Screen", [0, 0, 300, 200]),
  layer("rect", "Card", [20, 60, 100, 50], { inside: "Screen" }),
]]);
const id = (name: string) => sample.manifest.pages[0]!.nodes.find((node) => node.name === name)!.id.value;
const done = (more: Partial<Extract<PictureRunResult, { ok: true }>> = {}): PictureRunResult => ({
  ok: true, name: "Card", width: 100, height: 50, scale: 1, bytes: new Uint8Array(2048), fileName: "Card.png", mimeType: "image/png", ...more,
});

const settle = async () => act(async () => void (await vi.advanceTimersByTimeAsync(400)));
const open = async (names: string[] = ["Card"]) => {
  const view = render(<PictureExportDialog document={sample} pageId="page-1" source={{ kind: "layers", layer_ids: names.map(id) }} assets={() => []} onClose={() => {}} />);
  await settle();
  return view;
};
const last = () => runs.at(-1)!;
const press = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Save/ });

beforeEach(() => {
  vi.useFakeTimers();
  URL.createObjectURL = vi.fn(() => "blob:picture");
  URL.revokeObjectURL = vi.fn();
  localStorage.clear();
  runs.length = 0;
  saved.length = 0;
  setLocale("en");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("V5-F14 the export window", () => {
  it("draws the picture at once, shows its size in pixels and bytes, and saves those bytes", async () => {
    await open();
    expect(last().request).toMatchObject({ format: "png", size: { by: "scale", value: 1 }, background: "transparent", resampling: "smooth", outside: true, frame_fill: true });
    expect(saveButton().disabled).toBe(true);
    await act(async () => last().finish(done()));
    expect(screen.getByTestId("picture-facts").textContent).toBe("100 × 50 pixels · 2 KB");
    expect(screen.getByRole("img", { name: "Preview of Card" }).getAttribute("src")).toBe("blob:picture");
    await press("Save PNG");
    expect(saved).toEqual(["Card.png"]);
    expect(runs).toHaveLength(1);
  });

  it("has a quality for JPG, WebP and AVIF only, and a background beside JPG", async () => {
    await open();
    expect(screen.queryByRole("slider", { name: "Quality" })).toBeNull();
    await press("JPG");
    expect(screen.getByRole("slider", { name: "Quality" })).toBeTruthy();
    expect(screen.getByTestId("picture-jpg-background").textContent).toContain("JPG cannot be transparent");
    expect(last().request).toMatchObject({ format: "jpg", quality: 90, background: { r: 255, g: 255, b: 255 } });
    await press("AVIF");
    expect(screen.getByRole("slider", { name: "Quality" })).toBeTruthy();
    expect(screen.queryByTestId("picture-jpg-background")).toBeNull();
    await press("WebP");
    fireEvent.click(screen.getByRole("checkbox", { name: "Lossless" }));
    await settle();
    expect(screen.queryByRole("slider", { name: "Quality" })).toBeNull();
    expect(last().request).toMatchObject({ format: "webp", lossless: true, background: "transparent" });
  });

  it("takes a scale, a width or a height, and keeps the choice for the next time", async () => {
    const first = await open();
    await press("3×");
    expect(last().request.size).toEqual({ by: "scale", value: 3 });
    fireEvent.change(screen.getByRole("combobox", { name: "Size" }), { target: { value: "width" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Width in pixels" }), { target: { value: "640" } });
    await settle();
    expect(last().request.size).toEqual({ by: "width", value: 640 });
    first.unmount();
    await open();
    expect(last().request.size).toEqual({ by: "width", value: 640 });
  });

  it("says what is wrong with a size and draws nothing", async () => {
    await open();
    const count = runs.length;
    fireEvent.change(screen.getByRole("textbox", { name: "Scale" }), { target: { value: "100" } });
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("The scale of a picture is a number from 0.01 to 64.");
    expect(runs).toHaveLength(count);
    expect(saveButton().disabled).toBe(true);
  });

  it("offers the fill of a frame only for a frame", async () => {
    const first = await open();
    expect(screen.queryByRole("checkbox", { name: "Include the frame's fill" })).toBeNull();
    first.unmount();
    await open(["Screen"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include the frame's fill" }));
    await settle();
    expect(last().request.frame_fill).toBe(false);
  });

  it("exports an export area with the same choices, and no frame fill to leave out", async () => {
    const document = structuredClone(sample);
    document.manifest.pages[0]!.export_areas = [{ id: { value: "hero" } as never, name: "Hero", rect: { x: 0, y: 0, width: 200, height: 100 } }];
    render(<PictureExportDialog document={document} pageId="page-1" source={{ kind: "area", area_id: "hero" }} assets={() => []} onClose={() => {}} />);
    await settle();
    expect(screen.getByRole("dialog", { name: "Export Hero" })).toBeTruthy();
    expect(last().request.source).toEqual({ kind: "area", area_id: "hero" });
    expect(screen.queryByRole("checkbox", { name: "Include the frame's fill" })).toBeNull();
    // An area grows for shadows only, so the box does not say that it takes blurs too.
    expect(screen.getByRole("checkbox", { name: "Include shadows that reach outside the area", hidden: true })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Include shadows and blur around", hidden: true })).toBeNull();
    await press("JPG");
    expect(last().request.format).toBe("jpg");
  });

  it("stops the drawing on Cancel, on a new choice and on closing", async () => {
    const view = await open();
    expect(screen.getByText("Drawing the picture…").getAttribute("role")).toBe("status");
    const first = last();
    await press("2×");
    expect(first.cancel).toHaveBeenCalled();
    const second = last();
    await press("Cancel");
    expect(second.cancel).toHaveBeenCalled();
    expect(saveButton().disabled).toBe(true);
    await press("Draw again");
    const third = last();
    view.unmount();
    expect(third.cancel).toHaveBeenCalled();
  });


  it("names the layers that could not be drawn", async () => {
    await open(["Screen", "Card"]);
    await act(async () => last().finish(done({ leftOut: ["Title"] })));
    expect(screen.getByTestId("picture-left-out").textContent).toBe("Missing from this picture, because it could not be drawn: Title.");
    expect(saveButton().disabled).toBe(false);
  });

  it("names the hidden layers that are not in the picture", async () => {
    await open(["Screen", "Card"]);
    await act(async () => last().finish(done({ hidden: ["Old note", "Draft"] })));
    expect(screen.getByTestId("picture-hidden").textContent).toBe("Left out, because hidden: Old note, Draft.");
    expect(saveButton().disabled).toBe(false);
  });

  it("trims the margins of every format when asked", async () => {
    await open();
    expect(last().request.trim).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Trim transparent margins" }));
    await settle();
    expect(last().request.trim).toBe(true);
    await press("JPG");
    expect(last().request.trim).toBe(true);
  });

  it("offers SVG with its own settings, and nothing that means nothing to it", async () => {
    await open();
    await press("SVG");
    expect(last().request).toMatchObject({ format: "svg", svg: { layer_ids: false, pictures: true, picture_scale: 2, text: "outlines" } });
    expect(screen.queryByRole("slider", { name: "Quality" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Text in the SVG" }), { target: { value: "text" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Layer names as ids" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Scale of those pictures" }), { target: { value: "3" } });
    await settle();
    expect(last().request.svg).toEqual({ layer_ids: true, pictures: true, picture_scale: 3, text: "text" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Keep what SVG cannot draw as pictures inside" }));
    await settle();
    expect(last().request.svg?.pictures).toBe(false);
    expect(screen.queryByRole("combobox", { name: "Scale of those pictures" })).toBeNull();
    await press("PNG");
    expect(last().request.svg).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Copy SVG code" })).toBeNull();
  });

  it("offers PDF with the pictures inside it, lists what is not plain shapes, and says that its text is shapes", async () => {
    await open();
    await press("PDF");
    expect(last().request).toMatchObject({ format: "pdf", pdf: { pictures: true, picture_scale: 2 } });
    expect(last().request.svg).toBeUndefined();
    expect(screen.queryByRole("combobox", { name: "Text in the SVG" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Layer names as ids" })).toBeNull();
    // A photo goes into a PDF as it is stored, so there is no quality to choose.
    expect(screen.queryByRole("slider", { name: "Quality" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Scale of those pictures" }), { target: { value: "3" } });
    await settle();
    expect(last().request.pdf).toEqual({ pictures: true, picture_scale: 3 });
    const made = { bytes: new TextEncoder().encode("%PDF-1.4"), fileName: "Card.pdf", mimeType: "application/pdf", width: 100.4, height: 33.6, textAsShapes: true as const, losses: [{ layer: "a", name: "Card", what: "soft shadow", picture: true }] };
    await act(async () => last().finish(done(made)));
    expect([...screen.getByTestId("picture-losses").querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Card: soft shadow, as a picture inside"]);
    expect(screen.getByText("The text in this PDF is drawn as shapes: it cannot be selected, searched or copied.")).toBeTruthy();
    expect(screen.getByTestId("picture-facts").textContent).toBe("100.4 × 33.6 pixels · 8 B");
    await act(async () => setLocale("pl"));
    expect(screen.getByText("Tekst w tym PDF jest zapisany jako kształty: nie da się go zaznaczyć, wyszukać ani skopiować.")).toBeTruthy();
    expect(screen.getByTestId("picture-facts").textContent).toContain("100,4 × 33,6");
    expect(screen.getByRole("checkbox", { name: "To, czego PDF nie narysuje, wstaw jako obrazy" })).toBeTruthy();
    await act(async () => setLocale("en"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Keep what a PDF cannot draw as pictures inside" }));
    await settle();
    expect(last().request.pdf?.pictures).toBe(false);
    await act(async () => last().finish(done({ fileName: "Card.pdf", mimeType: "application/pdf" })));
    expect(screen.queryByText(/drawn as shapes/)).toBeNull();
  });

  it("has words for everything the engine says an SVG does not hold", async () => {
    const source = ["vector.rs", "vector/pictures.rs", "vector/letters.rs"].map((file) => fs.readFileSync(path.resolve(process.cwd(), "../../benchmarks/native/adapter/src", file), "utf8")).join("");
    const said = [...new Set([...source.matchAll(/\.(?:lose|note)\([^;]*?"([a-z ]+)"/g)].map((found) => found[1]!))];
    expect(said).toContain("soft shadow");
    await open();
    await press("SVG");
    await act(async () => setLocale("pl"));
    await act(async () => last().finish(done({ bytes: new TextEncoder().encode("<svg/>"), fileName: "Card.svg", mimeType: "image/svg+xml", losses: said.map((what, at) => ({ layer: `${at}`, name: "Card", what, picture: true })) })));
    const lines = [...screen.getByTestId("picture-losses").querySelectorAll("li")].map((item) => item.textContent!);
    expect(lines.filter((line, at) => line.includes(said[at]!))).toEqual([]);
  });

  it("lists what the SVG does not hold as shapes, and copies its code", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await open();
    await press("SVG");
    const copy = () => screen.getByRole<HTMLButtonElement>("button", { name: "Copy SVG code" });
    expect(copy().disabled).toBe(true);
    const losses = [
      { layer: "a", name: "Card", what: "background blur", picture: true },
      { layer: "b", name: "Note", what: "link", picture: false },
      { layer: "c", name: "Title", what: "text", picture: false, shapes: true as const },
    ];
    await act(async () => last().finish(done({ bytes: new TextEncoder().encode("<svg/>"), fileName: "Card.svg", mimeType: "image/svg+xml", losses, fontsNotInside: true })));
    expect([...screen.getByTestId("picture-losses").querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "Card: background blur, as a picture inside",
      "Note: link, left out",
      "Title: text, as shapes",
    ]);
    expect(screen.getByText("Text is written without its fonts: another computer may draw it differently.")).toBeTruthy();
    await press("Copy SVG code");
    expect(writeText).toHaveBeenCalledWith("<svg/>");
    expect(screen.getByText("Copied the SVG code.")).toBeTruthy();
    // In Polish the word for "left out" must not bend with the gender of what was left out.
    await act(async () => setLocale("pl"));
    expect(screen.getByTestId("picture-losses").textContent).toContain("Note: odnośnik (pominięto)");
  });
  it("shows why no picture could be made", async () => {
    await open();
    await act(async () => last().finish({ ok: false, message: "The picture would be 40000 × 50 pixels." }));
    expect(screen.getByRole("alert").textContent).toBe("The picture would be 40000 × 50 pixels.");
    expect(saveButton().disabled).toBe(true);
  });
});

describe("SVG and PDF have no links", () => {
  const linked = documentOf("Shop", [[
    layer("frame", "Screen", [0, 0, 300, 200]),
    layer("rect", "Card", [20, 60, 100, 50], { inside: "Screen", link: { to: "https://example.org/" } }),
  ]]);
  const linkedId = (name: string) => linked.manifest.pages[0]!.nodes.find((node) => node.name === name)!.id.value;

  it("says once, for SVG or PDF, that those files have no links, and not for PNG", async () => {
    render(<PictureExportDialog document={linked} pageId="page-1" source={{ kind: "layers", layer_ids: [linkedId("Card")] }} assets={() => []} onClose={() => {}} />);
    await settle();
    expect(screen.queryByText("SVG and PDF have no links.")).toBeNull();
    await press("SVG");
    expect(screen.getByText("SVG and PDF have no links.")).toBeTruthy();
    expect(screen.getAllByText("SVG and PDF have no links.")).toHaveLength(1);
    await press("PDF");
    expect(screen.getAllByText("SVG and PDF have no links.")).toHaveLength(1);
    await press("PNG");
    expect(screen.queryByText("SVG and PDF have no links.")).toBeNull();
    await act(async () => setLocale("pl"));
    await press("SVG");
    expect(screen.getByText("SVG i PDF nie mają linków.")).toBeTruthy();
  });

  it("says nothing about a private layer the picture does not show", async () => {
    const secret = documentOf("Shop", [[
      layer("frame", "Screen", [0, 0, 300, 200]),
      layer("rect", "Hidden note", [20, 60, 100, 50], { inside: "Screen", semantic_role: "private", link: { to: "https://example.org/" } }),
    ]]);
    render(<PictureExportDialog document={secret} pageId="page-1" source={{ kind: "layers", layer_ids: [secret.manifest.pages[0]!.nodes[0]!.id.value] }} assets={() => []} onClose={() => {}} />);
    await settle();
    await press("SVG");
    expect(screen.queryByText("SVG and PDF have no links.")).toBeNull();
  });

  it("says nothing when the chosen layers hold no links", async () => {
    await open();
    await press("SVG");
    expect(screen.queryByText("SVG and PDF have no links.")).toBeNull();
  });
});

