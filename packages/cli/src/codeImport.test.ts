// AI15: a local page becomes editable layers that the real engine lays out, with a source map and a report of every gap.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentStore, parseId, unpackArchiveBytes, type Document, type Node } from "@layouthero/core";
import { projectLayoutBoxes } from "@layouthero/quality";
import { openRustRenderer } from "@layouthero/renderer";
import { main } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const shop = path.join(here, "../fixtures/shop");
const wasm = path.join(here, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-import-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  return { code: await main(["code", "import", ...args]), out: lines.join("\n") };
}

async function load(folder: string) {
  const archive = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(path.join(folder, "page.lhproj"))));
  const json = (name: string) => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
  return { document: archive.archive!.document as Document, map: json("source-map.json"), report: json("report.json") };
}

async function boxes(document: Document, width: number): Promise<Record<string, { x: number; y: number; width: number; height: number }>> {
  const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasm)));
  try {
    const result = projectLayoutBoxes(renderer, document, [width])[0]!.boxes;
    return Object.fromEntries(result.map((box) => [box.id, box]));
  } finally {
    renderer.dispose();
  }
}

describe("AI15 code import", () => {
  it("turns the page into editable layers with a source map, and edits move the real layout", async () => {
    const out = path.join(dir, "import");
    const result = await run(path.join(shop, "index.html"), "--out", out, "--width", "960");
    expect(result.code).toBe(0);
    const { document, map, report } = await load(out);
    const nodes: Node[] = document.manifest.pages[0]!.nodes;
    const at = (suffix: string): Node => {
      const entry = map.entries.find((item: any) => item.source.dom_path.endsWith(suffix));
      return nodes.find((node) => node.id.value === entry.node_id)!;
    };
    expect(nodes.every((node) => (node.kind === "frame" || node.kind === "text") && node.asset_ref === null)).toBe(true);
    expect(map.entries.map((entry: any) => entry.node_id).sort()).toEqual(nodes.map((node) => node.id.value).sort());

    const offer = at("main.offer:2");
    expect(offer).toMatchObject({ kind: "frame", max: [720, 100_000], paint: { r: 255, g: 255, b: 255 }, layout: { kind: "column", gap: 16, padding: { top: 32, right: 24, bottom: 40, left: 24 } } });
    const title = at("h1:1");
    expect(title.text).toMatchObject({ characters: "Chairs made to last", font_size: 40 });
    expect(title.paint).toEqual({ kind: "solid", r: 0x1b, g: 0x1f, b: 0x3b, a: 255 });
    const buy = at("button.buy:3");
    expect(buy).toMatchObject({ kind: "frame", paint: { r: 0x27, g: 0x47, b: 0xd9 }, layout: { padding: { top: 12, left: 20 } }, surface: { corners: { radii: [8, 8, 8, 8] } } });
    expect(at("button.buy:3>#text:1").paint).toMatchObject({ r: 255, g: 255, b: 255 });
    // ".bar .brand" wins over "a", and "a" still colours the menu.
    expect(at("a.brand:1").paint).toMatchObject({ r: 0x1b });
    expect(at("a:2").paint).toMatchObject({ r: 0x27 });
    expect(at("a:2").text).toMatchObject({ characters: "Lamps & light" });

    const before = await boxes(document, 960);
    expect(before[offer.id.value]).toMatchObject({ x: 0, width: 720 });
    expect(before[title.id.value]).toMatchObject({ x: 24, y: before[offer.id.value]!.y + 32 });

    const store = new DocumentStore({ document });
    const edited = store.applyBatch({
      expected_revision: document.manifest.revision,
      operations: [
        { kind: "UpdateNode", id: parseId(title.id.value), patch: { text: { ...title.text!, characters: "Lamps" } } },
        { kind: "UpdateNode", id: offer.id, patch: { layout: { ...offer.layout, gap: 24 } as Node["layout"] } },
      ],
    });
    expect(edited.ok).toBe(true);
    const after = await boxes(store.getDocument(), 960);
    expect(after[buy.id.value]!.y - before[buy.id.value]!.y).toBeCloseTo(16, 3);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual(nodes.map((node) => node.id.value));
    expect(report.dom.children.length).toBeGreaterThan(1);
    expect(report.document_tree[0].children).toHaveLength(2);
  });

  it("runs no foreign script, sends nothing and names every gap", async () => {
    const sent = vi.spyOn(globalThis, "fetch");
    const out = path.join(dir, "import");
    const { out: printed } = await run(path.join(shop, "index.html"), "--out", out);
    const { document, report } = await load(out);
    expect(sent).not.toHaveBeenCalled();
    expect(JSON.stringify(document)).not.toContain("changed by a script");
    // `line-height: 1.2` of a 40 px heading.
    expect(document.manifest.pages[0]!.nodes.find((node) => node.text?.font_size === 40)!.text!.line_height).toBe(48);
    const messages: string[] = report.missing.map((entry: any) => `${entry.code} ${entry.message}`);
    for (const part of [
      "SCRIPT_NOT_EXECUTED onload on <body>", "SCRIPT_NOT_EXECUTED Scripts are not executed", "IMAGE_NOT_IMPORTED",
      "https://cdn.example.com/theme.css is outside the folder", '@import "https://cdn.example.com/reset.css"; was not followed',
      'The selector ".buy:hover"', '"@media (max-width: 600px)" do not apply at 1280 px', "INLINE_FORMATTING_FLATTENED",
    ]) {
      expect(messages.some((message) => message.includes(part)), part).toBe(true);
      expect(printed).toContain(part.split(" ").slice(1).join(" "));
    }
    expect(report).toMatchObject({ scripts_executed: 0, network_requests: 0, raster_layers: 0 });
  });

  it("stays inside the folder and never overwrites", async () => {
    const site = path.join(dir, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(dir, "secret.css"), ".x { color: #ff0000 }");
    fs.symlinkSync(path.join(dir, "secret.css"), path.join(site, "linked.css"));
    fs.writeFileSync(path.join(site, "index.html"), `<link rel=stylesheet href="../secret.css"><link rel=stylesheet href="linked.css"><link rel=stylesheet href="%2e%2e/secret.css"><body><p class="x">Hello</p></body>`);
    const out = path.join(dir, "import");
    expect((await run(path.join(site, "index.html"), "--out", out)).code).toBe(0);
    const { document, report } = await load(out);
    expect(report.missing_summary.EXTERNAL_ASSET_UNSUPPORTED).toBe(3);
    expect(document.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!.paint).toMatchObject({ r: 0 });
    const kept = fs.readFileSync(path.join(out, "page.lhproj"));
    const again = await run(path.join(site, "index.html"), "--out", out);
    expect(again).toMatchObject({ code: 1, out: expect.stringContaining("already exists") });
    expect(fs.readFileSync(path.join(out, "page.lhproj")).equals(kept)).toBe(true);
    fs.symlinkSync(path.join(dir, "secret.css"), path.join(site, "page.html"));
    expect((await run(path.join(site, "page.html"), "--out", path.join(dir, "b"), "--root", site)).code).toBe(1);
  });
});
