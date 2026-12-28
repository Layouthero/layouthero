// V5-F14: "Export all" in Deliver with the real engine: the list before the export, then the ZIP it saves.
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createOwnerActor, DocumentStore, fromJson, type Document } from "@layouthero/core";
import { readZip } from "@layouthero/export";
import { openRustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { saveFile } from "../../support/saveFile.ts";
import { ExportAllCard } from "./ExportAllCard.tsx";

vi.mock("../../support/saveFile.ts", () => ({ saveFile: vi.fn() }));

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = path.resolve(here, "../../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json");
const built = fs.existsSync(wasmPath);

/** The fixture with a folder in the name of one layer, a row on it and one on the hidden layer. */
function design(): Document {
  const document = fromJson(fs.readFileSync(fixture, "utf8"));
  for (const node of document.manifest.pages[0]!.nodes) {
    if (node.id.value === "card") {
      node.name = "icons/card";
      node.export_settings = [{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }];
    }
    if (node.id.value === "ghost") node.export_settings = [{}];
  }
  return document;
}

function project(document: Document): LocalProject {
  return {
    opened: { projectId: "p" } as LocalProject["opened"],
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { listAssets: async () => ({ ok: true as const, value: { assets: [], rejected: [] } }) } as unknown as LocalProject["session"],
  };
}

describe.skipIf(!built)("Export all", () => {
  let bytes: Uint8Array;
  beforeAll(() => {
    bytes = new Uint8Array(fs.readFileSync(wasmPath));
  });
  afterEach(() => vi.mocked(saveFile).mockClear());

  it("lists the files with the missing ones, then saves them as one ZIP", async () => {
    render(<ExportAllCard project={project(design())} loadRenderer={() => openRustRenderer(bytes)} />);
    expect(screen.queryByRole("button", { name: "Pobierz ZIP" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pokaż 3 pliki" }));
    const list = await screen.findByTestId("export-all-list", undefined, { timeout: 20_000 });
    expect([...list.querySelectorAll(".lh-export-all-path")].map((item) => item.textContent)).toEqual(["icons/card.png", "icons/card@2x.png", "Ghost.png"]);
    expect(list.querySelector("[data-missing]")!.textContent).toContain("Zabraknie go: Warstwa jest ukryta.");
    expect(vi.mocked(saveFile)).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Pobierz ZIP" }));
    await waitFor(() => expect(vi.mocked(saveFile)).toHaveBeenCalledTimes(1), { timeout: 20_000 });
    const [name, blob] = vi.mocked(saveFile).mock.calls[0]!;
    expect(name).toBe("export-all.zip");
    const zip = new Uint8Array(await (blob as Blob).arrayBuffer());
    expect(readZip(zip).map((entry) => entry.path)).toEqual(["icons/card.png", "icons/card@2x.png"]);
    await screen.findByText("Zapisano export-all.zip: 2 pliki. Zabraknie 1 pliku.");
  }, 60_000);

  // The list stands while areas are deleted and renamed on the same screen.
  it("lists again, and saves nothing, when the design changed after the list was made", async () => {
    const opened = project(design());
    render(<ExportAllCard project={opened} loadRenderer={() => openRustRenderer(bytes)} />);
    fireEvent.click(screen.getByRole("button", { name: "Pokaż 3 pliki" }));
    await screen.findByTestId("export-all-list", undefined, { timeout: 20_000 });
    const store = opened.commands as DocumentStore;
    const card = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "card")!;
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: card.id, patch: { name: "tile" } }] }).ok).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Pobierz ZIP" }));
    await screen.findByText("Projekt się zmienił po zrobieniu tej listy. To jest nowa lista.", undefined, { timeout: 20_000 });
    expect(vi.mocked(saveFile)).not.toHaveBeenCalled();
    expect([...screen.getByTestId("export-all-list").querySelectorAll(".lh-export-all-path")].map((item) => item.textContent)).toEqual(["tile.png", "tile@2x.png", "Ghost.png"]);

    fireEvent.click(screen.getByRole("button", { name: "Pobierz ZIP" }));
    await waitFor(() => expect(vi.mocked(saveFile)).toHaveBeenCalledTimes(1), { timeout: 20_000 });
  }, 60_000);

  it("says where to add rows when there are none", () => {
    render(<ExportAllCard project={project(fromJson(fs.readFileSync(fixture, "utf8")))} />);
    expect(screen.getByText(/Brak wierszy eksportu/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
