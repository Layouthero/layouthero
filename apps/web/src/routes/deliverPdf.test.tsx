// X.08: the export areas card offers a PDF with one page per area (raster pages).
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, createOwnerActor, createExportAreaCommand } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { makeInspectDocument } from "../test/exportDocFixture";
import { makePng } from "../export/pngEncode.test.util.ts";
import { Deliver } from "./Deliver";
import { openDeliverPart } from "../test/deliverView.ts";
import { readZip } from "../export/zip.ts";

function project(): LocalProject {
  const commands = new DocumentStore({ document: makeInspectDocument(), defaultActor: createOwnerActor("owner-1") });
  const doc = commands.getDocument();
  for (const [name, x] of [["Hero", 0], ["Footer", 100]] as const) {
    const built = createExportAreaCommand({ document: commands.getDocument(), pageId: doc.manifest.pages[0]!.id.value, name, rect: { x, y: 0, width: 60, height: 40 } });
    if (!built.ok) throw new Error(built.message);
    commands.applyBatch(built.batch);
  }
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true as const, value: { assets: [] as never[], rejected: [] as [] } }),
  } as unknown as LocalProject["session"];
  return { opened: { projectId: "p" } as LocalProject["opened"], commands, session };
}

function renderer(): RustRenderer {
  return {
    projectShapes: (doc: { manifest: { revision: number } }, width: number, height: number) => ({
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: "x",
      nodes: [],
      diagnostics: [],
      png: makePng(width, height, 4, (px, py) => [px % 256, py % 256, 50, 255]).png,
      rgba: new Uint8Array(width * height * 4),
    }),
    dispose: vi.fn(),
  } as unknown as RustRenderer;
}

afterEach(() => vi.restoreAllMocks());

describe("Deliver export areas: PDF", () => {
  it("builds one PDF page per area at the area's 1x size", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:pdf";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clicks: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      clicks.push(this as HTMLAnchorElement);
    });
    render(
      <LocalProjectContext.Provider value={project()}>
        <Deliver loadRenderer={async () => renderer()} />
      </LocalProjectContext.Provider>,
    );
    openDeliverPart("export-areas");
    fireEvent.click(await screen.findByRole("button", { name: "PDF" }));
    expect(screen.getByText(/tekstu nie da się zaznaczyć/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pobierz PDF, 2 strony" }));
    await waitFor(() => expect(clicks.length).toBe(1));
    expect(clicks[0]!.download).toBe("export-areas.pdf");
    expect(blobs[0]!.type).toBe("application/pdf");
    const text = Buffer.from(await blobs[0]!.arrayBuffer()).toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    expect(text).toContain("/MediaBox [0 0 45 30]"); // 60x40 px at 0.75 pt/px
    await waitFor(() => expect(screen.getByTestId("export-area-status").textContent).toContain("PDF"));
  });

  it("X.08: downloads one zip with every area at 1x, 2x and 3x", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:zip";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    render(
      <LocalProjectContext.Provider value={project()}>
        <Deliver loadRenderer={async () => renderer()} />
      </LocalProjectContext.Provider>,
    );
    openDeliverPart("export-areas");
    fireEvent.click(await screen.findByTestId("export-area-package"));
    await waitFor(() => expect(blobs.length).toBe(1));
    const entries = readZip(new Uint8Array(await blobs[0]!.arrayBuffer()));
    expect(entries.map((e) => e.path)).toEqual([
      "Hero@1x.png", "Footer@1x.png", "Hero@2x.png", "Footer@2x.png", "Hero@3x.png", "Footer@3x.png",
    ]);
    const size = (bytes: Uint8Array) => [new DataView(bytes.buffer, bytes.byteOffset).getUint32(16), new DataView(bytes.buffer, bytes.byteOffset).getUint32(20)];
    expect(size(entries[0]!.bytes)).toEqual([60, 40]);
    expect(size(entries[4]!.bytes)).toEqual([180, 120]);
  });
});
