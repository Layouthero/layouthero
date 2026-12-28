// V5-F14 with V5-F14 0.4.2: PDF rows in "Export all": the list says before the export what a PDF leaves out, and a row
// writes with its own settings what the export window writes with the same ones.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION } from "@layouthero/core";
import { readZip } from "@layouthero/export";
import { buildMcpServeServer, main } from "./index";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-export-pdf-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });

/** A card with a soft shadow, which a PDF holds only as a picture, and the rows it is exported with. */
function design(rows: unknown[]): string {
  const card = {
    id: id("Card"), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    geometry: { x: 0, y: 0, width: 60, height: 40, rotation: 0 },
    surface: { shadows: [{ id: "s", kind: "outer", offset_x: 4, offset_y: 4, blur: 8, spread: 0, color: { r: 0, g: 0, b: 0, a: 128 }, visible: true }] },
    export_settings: rows,
  };
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: ["export.settings.1"],
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: [id("Card")], nodes: [card] }],
    },
    tokens: [],
    components: [],
  }));
  return file;
}

async function call(file: string, args: Record<string, unknown>): Promise<{ type: string; text?: string; data?: string; resource?: { blob: string } }[]> {
  const { server, close } = await buildMcpServeServer(file);
  try {
    await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
    return JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_all", arguments: args } })))!).result.content;
  } finally {
    close();
  }
}

describe("PDF rows of Export all", () => {
  it("names in the list, before the export, what the PDF does not hold as shapes", async () => {
    const [answer] = await call(design([{ format: "pdf", pdf: { pictures: false } }, { format: "pdf" }]), { list_only: true });
    const listed = JSON.parse(answer!.text!) as { files: { path: string; losses?: { what: string; picture: boolean }[] }[] };
    expect(listed.files.map((file) => file.path)).toEqual(["Card.pdf", "Card-2.pdf"]);
    expect(listed.files.map((file) => file.losses?.map((loss) => [loss.what, loss.picture]))).toEqual([[["soft shadow", false]], [["soft shadow", true]]]);
  });

  it("writes a row with the settings it keeps, as the export window writes them", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const file = design([{ format: "pdf", pdf: { pictures: false } }]);
    const out = path.join(dir, "out.zip");
    await main(["export-all", file, "--out", out]);
    const alone = path.join(dir, "alone.pdf");
    await main(["picture", file, "--layer", "Card", "--out", alone, "--no-pictures-inside"]);
    expect(Buffer.from(readZip(new Uint8Array(fs.readFileSync(out)))[0]!.bytes).equals(fs.readFileSync(alone))).toBe(true);
  });
});
