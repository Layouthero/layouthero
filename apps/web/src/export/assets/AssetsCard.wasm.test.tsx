// V5-F14: "Assets" in Deliver with the real engine: the list with its thumbnails, one download, the ZIP of all, the
// photo data and the drag to the desktop.
import * as React from "react";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createOwnerActor, DocumentStore, FORMAT_VERSION, fromJson, type Document } from "@layouthero/core";
import { crc32, readZip } from "@layouthero/export";
import { openRustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { saveFile } from "../../support/saveFile.ts";
import { AssetsCard } from "./AssetsCard.tsx";

vi.mock("../../support/saveFile.ts", () => ({ saveFile: vi.fn() }));

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const built = fs.existsSync(wasmPath);

const chunk = (kind: string, body: Uint8Array): Buffer => {
  const typed = Buffer.concat([Buffer.from(kind, "latin1"), body]);
  const out = Buffer.alloc(typed.length + 8);
  out.writeUInt32BE(body.length, 0);
  typed.copy(out, 4);
  out.writeUInt32BE(crc32(typed), typed.length + 4);
  return out;
};
/** A PNG of one colour; with `place`, its EXIF says where it was taken. */
function png(place: boolean): Buffer {
  const header = Buffer.from([0, 0, 0, 4, 0, 0, 0, 3, 8, 2, 0, 0, 0]);
  const rows = Buffer.concat([0, 1, 2].map(() => Buffer.from([0, ...Array(12).fill(100)])));
  // A TIFF block with one entry: the pointer to the GPS directory.
  const gps = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), ...(place ? [chunk("eXIf", gps)] : []), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const PHOTO = png(true);
const REF = createHash("sha256").update(PHOTO).digest("hex");

const id = (value: string) => ({ value });
const node = (kind: string, name: string, parent: string | null, [x, y, width, height]: number[], extra: Record<string, unknown> = {}) => ({
  id: id(name), kind, name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x, y, width, height, rotation: 0 },
  ...extra,
});

function design(more: ReturnType<typeof node>[] = []): Document {
  const nodes = [
    ...more,
    node("rect", "card", null, [0, 0, 40, 20], { export_settings: [{}] }),
    node("frame", "close", null, [50, 0, 24, 24], { paint: { kind: "none" }, children: [id("bar")] }),
    node("rect", "bar", "close", [2, 10, 20, 4]),
    node("image", "photo", null, [0, 40, 40, 30], { asset_ref: REF, paint: { kind: "none" } }),
    node("rect", "secret", null, [50, 40, 40, 30], { semantic_role: "private", export_settings: [{}] }),
    node("rect", "gone", null, [100, 40, 40, 30], { visible: false, export_settings: [{}] }),
  ];
  return fromJson(JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: ["export.settings.1"],
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id), nodes }],
    },
    tokens: [],
    components: [],
  }));
}

function project(document: Document): LocalProject {
  return {
    opened: { projectId: "p" } as LocalProject["opened"],
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { listAssets: async () => ({ ok: true as const, value: { assets: [{ sha256: REF, mimeType: "image/png", bytes: new Uint8Array(PHOTO) }], rejected: [] } }) } as unknown as LocalProject["session"],
  };
}

const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const rows = () => screen.getByTestId("assets").querySelectorAll("li[data-asset]");
const row = (name: string) => screen.getByRole("checkbox", { name: `Uwzględnij ${name}` }).closest("li")!;
const saved = async (): Promise<{ name: string; bytes: Uint8Array }> => {
  await waitFor(() => expect(vi.mocked(saveFile)).toHaveBeenCalled(), { timeout: 20_000 });
  const [name, blob] = vi.mocked(saveFile).mock.calls.at(-1)!;
  vi.mocked(saveFile).mockClear();
  return { name, bytes: new Uint8Array(await (blob as Blob).arrayBuffer()) };
};
const zipped = (bytes: Uint8Array) => new Map(readZip(bytes).map((entry) => [entry.path, Buffer.from(entry.bytes)]));

describe.skipIf(!built)("Assets", () => {
  let engine: Uint8Array;
  let made = 0;
  beforeAll(() => {
    engine = new Uint8Array(fs.readFileSync(wasmPath));
  });
  beforeEach(() => {
    URL.createObjectURL = () => `blob:asset-${(made += 1)}`;
    URL.revokeObjectURL = () => {};
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(CHROME);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.mocked(saveFile).mockClear();
  });

  /** With the switch of the private layers note on, unless said otherwise. */
  const shown = async (includePrivate = true) => {
    render(<AssetsCard project={project(design())} loadRenderer={() => openRustRenderer(engine)} includePrivate={includePrivate} />);
    await waitFor(() => expect(screen.getByTestId("assets").querySelectorAll("img")).toHaveLength(includePrivate ? 4 : 3), { timeout: 20_000 });
  };

  it("has no private layer and no word of one in the list or the ZIP, with the switch off", async () => {
    await shown(false);
    expect(screen.getByTestId("assets").textContent).not.toContain("secret");
    expect(screen.getByTestId("assets").textContent).toContain("Warstwy prywatne i poufne są pominięte, dopóki nie włączysz ich wyżej");
    fireEvent.click(screen.getByRole("button", { name: "Pobierz wszystko (ZIP)" }));
    const files = zipped((await saved()).bytes);
    expect([...files.keys()].sort()).toEqual(["card.png", "icons/close.svg", "manifest.json", "pictures/photo.png"]);
    expect(files.get("manifest.json")!.toString("utf8")).not.toContain("secret");
  }, 60_000);

  it("lists each export row, icon and picture once with a thumbnail, a private one marked and no hidden one", async () => {
    await shown();
    expect([...rows()].map((item) => item.querySelector(".lh-hand-over-name")!.textContent)).toEqual(["card", "secret", "close", "photo"]);
    expect(row("secret").textContent).toContain("Pokazuje warstwę prywatną");
    expect(row("card").textContent).not.toContain("Pokazuje");
    expect(row("close").textContent).toContain("Ikona, rozpoznana po rozmiarze");
    expect(row("photo").textContent).toContain("Zawiera lokalizację");
  }, 60_000);

  it("saves all of them as one ZIP with its list, and the picture always without its place", async () => {
    await shown();
    fireEvent.click(screen.getByRole("button", { name: "Pobierz wszystko (ZIP)" }));
    const all = await saved();
    expect(all.name).toBe("assets.zip");
    expect([...zipped(all.bytes).keys()].sort()).toEqual(["card.png", "icons/close.svg", "manifest.json", "pictures/photo.png", "secret.png"]);
    expect(zipped(all.bytes).get("pictures/photo.png")).toEqual(png(false));

    // There is no way to take the place along: the stored picture stays in the project.
    expect(screen.queryByRole("checkbox", { name: /dane zdjęcia/ })).toBeNull();
    expect(screen.getByTestId("assets").textContent).toContain("Pobrane pliki nie zawierają lokalizacji, danych aparatu ani komentarzy ze zdjęć.");
  }, 60_000);

  it("saves only the ticked ones", async () => {
    await shown();
    fireEvent.click(screen.getByRole("checkbox", { name: "Uwzględnij close" }));
    fireEvent.click(screen.getByRole("button", { name: "Pobierz 3 zaznaczone (ZIP)" }));
    expect([...zipped((await saved()).bytes).keys()].sort()).toEqual(["card.png", "manifest.json", "pictures/photo.png", "secret.png"]);
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz wszystko" }));
    fireEvent.click(screen.getByRole("button", { name: "Odznacz wszystko" }));
    expect(screen.getByRole("button", { name: /zaznaczonego|zaznaczonych/ })).toHaveProperty("disabled", true);
  }, 60_000);

  it("saves one file as it is, and in the format and size chosen for it", async () => {
    await shown();
    fireEvent.click(within(row("close")).getByRole("button", { name: "Pobierz close" }));
    const svg = await saved();
    expect(svg.name).toBe("close.svg");
    expect(new TextDecoder().decode(svg.bytes)).toContain("<svg");

    fireEvent.change(screen.getByRole("combobox", { name: "Format: close" }), { target: { value: "png" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Rozmiar: close" }), { target: { value: "2" } });
    fireEvent.click(within(row("close")).getByRole("button", { name: "Pobierz close" }));
    const picture = await saved();
    expect(picture.name).toBe("close.png");
    expect(Buffer.from(picture.bytes).readUInt32BE(16)).toBe(48);
  }, 60_000);

  it("says what an SVG does not hold as the design has it", async () => {
    const glass = node("rect", "glass", null, [0, 0, 30, 30], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 128 }, export_settings: [{ format: "svg" }], surface: { blur: { kind: "background", radius: 8 } } });
    render(<AssetsCard project={project(design([glass]))} loadRenderer={() => openRustRenderer(engine)} />);
    await waitFor(() => expect(row("glass").textContent).toContain("glass: rozmycie tła"), { timeout: 20_000 });
    fireEvent.click(screen.getByRole("button", { name: "Pobierz wszystko (ZIP)" }));
    await saved();
    expect((await screen.findByTestId("assets-said")).textContent).toContain("glass.svg: glass: rozmycie tła");
  }, 60_000);

  it("gives a file for a thumbnail that is dragged out", async () => {
    await shown();
    const image = row("close").querySelector("img")!;
    const data = new Map<string, string>();
    fireEvent.dragStart(image, { dataTransfer: { setData: (type: string, value: string) => data.set(type, value) } });
    expect(data.get("DownloadURL")).toBe(`image/svg+xml:close.svg:${image.getAttribute("src")}`);
  }, 60_000);

  it("says to use Download where a browser gives no file for a drag", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; rv:140.0) Gecko/20100101 Firefox/140.0");
    await shown();
    expect(screen.getByText("Ta przeglądarka nie pozwala przeciągać plików. Użyj „Pobierz”.")).toBeTruthy();
    expect(row("close").querySelector("img")!.getAttribute("draggable")).toBe("false");
  }, 60_000);
});
