// V5-F14 with V5-E03: a row, "Export all" and "Assets" save no picture with boxes where emoji or Japanese letters
// belong because the file of their font did not load; the list says why.
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createOwnerActor, DocumentStore, PINNED_FONT_ID, type Document } from "@layouthero/core";
import { readZip } from "@layouthero/export";
import { openRustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { saveFile } from "../../support/saveFile.ts";
import { documentOf, layer } from "../../test/realDoc.ts";
import { AssetsCard } from "../assets/AssetsCard.tsx";
import { ExportAllCard } from "./ExportAllCard.tsx";

vi.mock("../../support/saveFile.ts", () => ({ saveFile: vi.fn() }));

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const built = fs.existsSync(wasmPath);

/** A frame with rows that holds emoji, one that holds Japanese letters, and a plain one. */
function design(): Document {
  const document = documentOf("Fonts", [[
    layer("frame", "Party", [0, 0, 200, 40], { rgb: [255, 255, 255] }),
    layer("text", "Smile", [10, 10, 180, 20], { inside: "Party", rgb: [0, 0, 0], text: { characters: "Hi 😀", font_size: 16, font_id: PINNED_FONT_ID } }),
    layer("frame", "Tokyo", [0, 50, 200, 40], { rgb: [255, 255, 255] }),
    layer("text", "Hello", [10, 60, 180, 20], { inside: "Tokyo", rgb: [0, 0, 0], text: { characters: "こんにちは", font_size: 16, font_id: PINNED_FONT_ID } }),
    layer("rect", "Plain", [0, 100, 40, 20], { rgb: [10, 20, 30] }),
  ]]);
  for (const node of document.manifest.pages[0]!.nodes) if (["Party", "Tokyo", "Plain"].includes(node.name)) node.export_settings = [{}];
  return { ...document, script_fonts: { emoji: true, cjk: "ja" } };
}

function project(document: Document): LocalProject {
  return {
    opened: { projectId: "p" } as LocalProject["opened"],
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { listAssets: async () => ({ ok: true as const, value: { assets: [], rejected: [] } }) } as unknown as LocalProject["session"],
  };
}

describe.skipIf(!built)("exports without the emoji and Japanese fonts", () => {
  let engine: Uint8Array;
  beforeAll(() => {
    engine = new Uint8Array(fs.readFileSync(wasmPath));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    URL.createObjectURL = () => "blob:asset";
    URL.revokeObjectURL = () => {};
  });
  afterEach(() => vi.mocked(saveFile).mockClear());

  const zipped = async (): Promise<string[]> => {
    await waitFor(() => expect(vi.mocked(saveFile)).toHaveBeenCalled(), { timeout: 20_000 });
    const blob = vi.mocked(saveFile).mock.calls.at(-1)![1] as Blob;
    return readZip(new Uint8Array(await blob.arrayBuffer())).map((entry) => entry.path);
  };

  it("Export all lists both as missing, with the reason, and saves the plain one", async () => {
    render(<ExportAllCard project={project(design())} loadRenderer={() => openRustRenderer(engine)} />);
    fireEvent.click(screen.getByRole("button", { name: "Pokaż 3 pliki" }));
    const list = await screen.findByTestId("export-all-list", undefined, { timeout: 20_000 });
    const missing = [...list.querySelectorAll("[data-missing]")].map((item) => item.textContent);
    expect(missing).toHaveLength(2);
    expect(missing[0]).toContain("czcionki emoji");
    expect(missing[1]).toContain("japońskich");
    fireEvent.click(screen.getByRole("button", { name: "Pobierz ZIP" }));
    expect(await zipped()).toEqual(["Plain.png"]);
  }, 60_000);

  it("Assets saves the plain one and says why the others are not there", async () => {
    render(<AssetsCard project={project(design())} loadRenderer={() => openRustRenderer(engine)} />);
    const button = await screen.findByRole("button", { name: "Pobierz wszystko (ZIP)" });
    await waitFor(() => expect(button).not.toHaveProperty("disabled", true));
    fireEvent.click(button);
    const files = await zipped();
    expect(files.filter((file) => file.endsWith(".png"))).toEqual(["Plain.png"]);
    expect((await screen.findByRole("status")).textContent).toContain("czcionki emoji");
  }, 60_000);
});
