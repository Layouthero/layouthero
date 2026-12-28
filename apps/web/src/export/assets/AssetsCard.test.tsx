// V5-F14: "Assets" in Deliver where no engine is needed: stored pictures go as they are.
import * as React from "react";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createOwnerActor, DocumentStore, FORMAT_VERSION, fromJson, type Document } from "@layouthero/core";
import { crc32 } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { saveFile } from "../../support/saveFile.ts";
import { AssetsCard } from "./AssetsCard.tsx";

vi.mock("../../support/saveFile.ts", () => ({ saveFile: vi.fn() }));

const chunk = (kind: string, body: Uint8Array): Buffer => {
  const typed = Buffer.concat([Buffer.from(kind, "latin1"), body]);
  const out = Buffer.alloc(typed.length + 8);
  out.writeUInt32BE(body.length, 0);
  typed.copy(out, 4);
  out.writeUInt32BE(crc32(typed), typed.length + 4);
  return out;
};
/** A PNG whose stored rows are `megabytes` long, so that a few of them are more than the card keeps. */
function large(shade: number, megabytes: number): Buffer {
  const header = Buffer.from([0, 0, 0, 4, 0, 0, 0, 3, 8, 2, 0, 0, 0]);
  const rows = Buffer.alloc(megabytes * 1024 * 1024, shade);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const id = (value: string) => ({ value });
const picture = (name: string, asset: string) => ({
  id: id(name), kind: "image", name, parent_id: null, children: [], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "none" }, asset_ref: asset, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x: 0, y: 0, width: 40, height: 30, rotation: 0 },
});

function design(nodes: ReturnType<typeof picture>[]): Document {
  return fromJson(JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: [],
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: nodes.map((item) => item.id), nodes }],
    },
    tokens: [],
    components: [],
  }));
}

function project(document: Document, stored: readonly Uint8Array[]): LocalProject {
  const assets = stored.map((bytes) => ({ sha256: sha(bytes), mimeType: bytes[0] === 0xff ? "image/jpeg" : "image/png", bytes: new Uint8Array(bytes) }));
  return {
    opened: { projectId: "p" } as LocalProject["opened"],
    commands: new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") }),
    session: { listAssets: async () => ({ ok: true as const, value: { assets, rejected: [] } }) } as unknown as LocalProject["session"],
  };
}

const noEngine = async () => ({ dispose: () => {} }) as unknown as RustRenderer;

describe("Assets without an engine", () => {
  let made = 0;
  beforeEach(() => {
    made = 0;
    URL.createObjectURL = () => `blob:asset-${(made += 1)}`;
    URL.revokeObjectURL = () => {};
  });
  afterEach(() => {
    cleanup();
    vi.mocked(saveFile).mockClear();
  });

  it("makes each thumbnail once, also when together they are more than it keeps", async () => {
    const stored = Array.from({ length: 9 }, (_, at) => large(at + 1, 8));
    render(<AssetsCard project={project(design(stored.map((bytes, at) => picture(`photo ${at}`, sha(bytes)))), stored)} loadRenderer={noEngine} />);
    await waitFor(() => expect(made).toBeGreaterThanOrEqual(9), { timeout: 20_000 });
    await new Promise((done) => setTimeout(done, 1000));
    expect(made).toBe(9);
  }, 60_000);

  it("says how many items there are, since the list scrolls", async () => {
    const stored = Array.from({ length: 7 }, (_, at) => large(at + 1, 1));
    render(<AssetsCard project={project(design(stored.map((bytes, at) => picture(`photo ${at}`, sha(bytes)))), stored)} loadRenderer={noEngine} />);
    expect((await screen.findByTestId("assets-count")).textContent).toBe("7 elementów");
  });

  it("says in the interface language why a file is missing", async () => {
    const lost = large(1, 0);
    render(<AssetsCard project={project(design([picture("photo", sha(lost))]), [])} loadRenderer={noEngine} />);
    const button = await screen.findByRole("button", { name: "Pobierz photo" });
    await waitFor(() => expect(button).not.toHaveProperty("disabled", true));
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toContain("Tego obrazu nie ma w projekcie.");
  });

  it("hands over no picture whose photo data cannot be removed, and says why", async () => {
    // A JPEG that stops before its end: it is drawn, but what stands beside its pixels cannot all be read.
    const cut = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 3, 0, 4, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3]);
    render(<AssetsCard project={project(design([picture("photo", sha(cut))]), [cut])} loadRenderer={noEngine} />);
    const button = await screen.findByRole("button", { name: "Pobierz photo" });
    await waitFor(() => expect(button).not.toHaveProperty("disabled", true));
    // No way to take it with what stands beside its pixels.
    expect(screen.queryByRole("checkbox", { name: /dane zdjęcia/ })).toBeNull();
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toContain("Nie da się usunąć danych tego zdjęcia, więc ten plik jest pominięty.");
    expect(saveFile).not.toHaveBeenCalled();
  });
});
