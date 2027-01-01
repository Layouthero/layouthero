// V5-F14: what holds for a PDF beside how it looks (apps/web/src/export/pdfLooks.test.ts): its size, what it says
// about its text, what never leaves with it, and that it is a file of pages and nothing that runs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, fromJson, type Document } from "@layouthero/core";
import { McpImage } from "@layouthero/mcp";
import { openRustRenderer } from "@layouthero/renderer";
import { main } from "./index";
import { encodersBeside, pictureTool } from "./picture";

vi.setConfig({ testTimeout: 60_000 });

const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const engine = () => openRustRenderer(new Uint8Array(fs.readFileSync(process.env.LAYOUTHERO_ENGINE_WASM ?? ENGINE)));

const TEXT_AS_SHAPES = "The text in this PDF is drawn as shapes: it cannot be selected, searched or copied.";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-picture-pdf-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
type Rgb = [number, number, number];
const layer = (key: string, name: string, parent: string | null, [x, y, width, height]: number[], rgb: Rgb, more: Record<string, unknown> = {}) => ({
  id: id(key), kind: "rect", name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x, y, width, height, rotation: 0 }, ...more,
});
const words = (characters: string, more: Record<string, unknown> = {}) => ({ kind: "text", text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...more } });
const side = (name: string, [ax, ay]: number[], [bx, by]: number[]) => ({ id: name, p0: { x: ax, y: ay }, c1: { x: ax, y: ay }, c2: { x: bx, y: by }, p1: { x: bx, y: by } });

/** Text that would end a string, a dictionary and a stream of a PDF, and start a script, if it were written into one. */
const HOSTILE = "a) >> << /S /JavaScript /JS (app.alert\\(1)) >> <41> endstream endobj \u0001 \\";

function document(): Record<string, unknown> {
  const nodes = [
    layer("screen-7f3a", "Screen", null, [0, 0, 200, 120], [255, 255, 255], { kind: "frame" }),
    layer("card-91bc", "Card", "screen-7f3a", [10, 10, 100.4, 33.6], [200, 0, 0]),
    layer("other-55de", "Other", "screen-7f3a", [130.25, 20, 40, 40.5], [0, 120, 0]),
    layer("words-02aa", HOSTILE, "screen-7f3a", [10, 60, 180, 24], [0, 0, 0], words(`Zażółć ${HOSTILE}`, { runs: [{ start: 0, end: 6, link: "https://evil.example/run" }] })),
    layer("pay-c0de", "Salaries", "screen-7f3a", [60, 90, 40, 20], [0, 0, 200], { semantic_role: "confidential" }),
    layer("memo-beef", "Merger memo", "screen-7f3a", [110, 90, 80, 20], [0, 0, 200], { ...words("Merger on Monday"), semantic_role: "private" }),
    layer("soft-d00d", "Soft", "screen-7f3a", [20, 90, 24, 24], [250, 200, 0], {
      surface: {
        curves: [side("a", [0, 0], [24, 0]), side("b", [24, 0], [24, 24]), side("c", [24, 24], [0, 24]), side("d", [0, 24], [0, 0])],
        shadows: [{ id: "s", visible: true, kind: "outer", blur: 6, spread: 0, offset_x: 3, offset_y: 3, color: { r: 0, g: 0, b: 0, a: 160 } }],
      },
    }),
  ];
  nodes[0]!.children = nodes.slice(1).map((node) => node.id);
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("design-4d1f"), project_id: id("project-88ab"), title: "Secret title",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home-3c2e"), name: "Home page", ordered_root_ids: [id("screen-7f3a")], nodes, export_areas: [{ id: id("strip-1a2b"), name: "Strip", rect: { x: 0, y: 0, width: 120.5, height: 40.25 } }] }],
    },
    tokens: [],
    components: [],
  };
}
function design(): string {
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, JSON.stringify(document()));
  return file;
}

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const code = await main(["picture", ...args]);
  return { code, out: lines.join("\n") };
}

let made = 0;
async function pdf(...args: string[]): Promise<{ bytes: Buffer; out: string }> {
  const out = path.join(dir, `${(made += 1)}.pdf`);
  const result = await run(design(), ...args, "--out", out);
  expect(result.code, result.out).toBe(0);
  return { bytes: fs.readFileSync(out), out: result.out };
}

/** The file as one text, with the streams unpacked; on the way it is checked as a PDF reader would read it. */
function unpacked(bytes: Buffer): string {
  const raw = bytes.toString("latin1");
  expect(raw.startsWith("%PDF-1.4\n")).toBe(true);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(raw)![1]);
  const table = raw.slice(start);
  const count = Number(/^xref\n0 (\d+)\n/.exec(table)![1]);
  const rows = table.split("\n").slice(2, count + 2);
  expect(rows[0]).toBe("0000000000 65535 f ");
  expect(table).toContain(`trailer\n<< /Size ${count} /Root 1 0 R >>\n`);
  let text = "";
  let next = raw.indexOf("1 0 obj\n");
  for (let object = 1; object < count; object += 1) {
    expect(rows[object]).toMatch(/^\d{10} 00000 n $/);
    const at = Number(rows[object]!.slice(0, 10));
    // Each object follows the one before it, and the table says where.
    expect(at).toBe(next);
    const open = `${object} 0 obj\n`;
    expect(raw.slice(at, at + open.length)).toBe(open);
    let from = at + open.length;
    const stream = raw.indexOf("\nstream\n", from);
    const plain = raw.indexOf("\nendobj\n", from);
    let head: string;
    if (stream >= 0 && stream < plain) {
      head = raw.slice(from, stream);
      const length = Number(/\/Length (\d+)/.exec(head)![1]);
      const data = bytes.subarray(stream + 8, stream + 8 + length);
      from = stream + 8 + length;
      expect(raw.slice(from, from + 18)).toBe("\nendstream\nendobj\n");
      from += 18;
      text += `${head}\n${(head.includes("/FlateDecode") ? inflateSync(data) : data).toString("latin1")}\n`;
    } else {
      head = raw.slice(from, plain);
      from = plain + 8;
      text += `${head}\n`;
    }
    for (const found of head.matchAll(/(\d+) 0 R/g)) expect(Number(found[1])).toBeLessThan(count);
    next = from;
  }
  expect(next).toBe(start);
  return `${text}${table}`;
}

const box = (bytes: Buffer): number[] => /\/Type \/Page [^]*?\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(bytes.toString("latin1"))!.slice(1).map(Number);
const said = (out: string): number[] => /: ([\d.]+) × ([\d.]+) pixels/.exec(out)!.slice(1).map(Number);

describe("a PDF of layers", () => {
  it.each([
    { args: ["--layer", "Card"], size: [100.4, 33.6] },
    { args: ["--layer", "Card", "--scale", "2"], size: [200.8, 67.2] },
    { args: ["--layer", "Card", "--width", "300"], size: [300, 100.4] },
    // Several layers: the box around them, with no room added.
    { args: ["--layer", "Card", "--layer", "Other"], size: [160.25, 50.5] },
    { args: ["--area", "Strip"], size: [120.5, 40.25] },
  ])("has a page as large as what is exported: $args", async ({ args, size }) => {
    const made = await pdf(...args);
    const [width, height] = box(made.bytes);
    expect(Math.abs(width! - size[0]! * 0.75)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(height! - size[1]! * 0.75)).toBeLessThanOrEqual(0.01);
    // What is said is what the file has.
    expect(Math.abs(said(made.out)[0]! * 0.75 - width!)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(said(made.out)[1]! * 0.75 - height!)).toBeLessThanOrEqual(0.01);
  });

  it("says that its text is shapes, and says nothing where there is none", async () => {
    expect((await pdf("--layer", "Screen")).out).toContain(TEXT_AS_SHAPES);
    expect((await pdf("--layer", "Card")).out).not.toContain("shapes");
    const tool = pictureTool({ document: () => fromJson(JSON.stringify(document())) as Document, assets: () => ({}), engine, encoders: encodersBeside(ENGINE) });
    const answer = async (name: string) => {
      const picture = await tool.handler({ layers: [name], format: "pdf" }, undefined as never);
      if (!(picture instanceof McpImage)) throw new Error("no picture");
      return { info: picture.info as { warning?: string }, bytes: Buffer.from(picture.data, "base64") };
    };
    const screen = await answer("Screen");
    expect(screen.info.warning).toBe(TEXT_AS_SHAPES);
    expect((await answer("Card")).info.warning).toBeUndefined();
    // For an agent, private and confidential layers are grey boxes: no word of them is in the file.
    expect(unpacked(screen.bytes)).not.toMatch(/Merger|Salaries|Monday/);
    expect(unpacked(screen.bytes)).not.toContain("0 0 0.784 rg");
  });

  it("leaves private and confidential layers out, without a word of them, unless asked", async () => {
    const shown = unpacked((await pdf("--layer", "Screen")).bytes);
    expect(shown).not.toMatch(/Merger|Monday|Salaries|pay-c0de|memo-beef/);
    expect(shown).not.toContain("0 0 0.784 rg");
    expect(unpacked((await pdf("--layer", "Screen", "--include-private")).bytes)).toContain("0 0 0.784 rg");
  });

  it("holds no name, id, path, user or computer, no date, and is the same file twice", async () => {
    const first = await pdf("--layer", "Screen", "--include-private");
    const second = await pdf("--layer", "Screen", "--include-private");
    expect(second.bytes.equals(first.bytes)).toBe(true);
    const text = unpacked(first.bytes);
    for (const word of ["screen-7f3a", "card-91bc", "words-02aa", "design-4d1f", "project-88ab", "home-3c2e", "Home page", "Secret title", dir, os.userInfo().username, os.hostname()]) expect(text, word).not.toContain(word);
    expect(text).not.toMatch(/\/Info|\/Metadata|<x:xmpmeta|\/CreationDate|\/ModDate|\/Producer|\/Creator|\/Author|\/Title|\/ID\b/);
  });

  it("writes no script, no action and no link, whatever a name or a text says", async () => {
    const text = unpacked((await pdf("--layer", "Screen")).bytes);
    expect(text).not.toMatch(/JavaScript|\/JS\b|\/Launch|\/URI|\/OpenAction|\/AA\b|\/Annots|\/EmbeddedFile|\/AcroForm|app\.alert|evil\.example/);
  });

  it("leaves out a soft shadow when pictures are not wanted inside, and names the layer", async () => {
    const inside = await pdf("--layer", "Soft");
    expect(inside.out).toContain("Soft: soft shadow, as a picture inside");
    expect(unpacked(inside.bytes)).toContain("/Subtype /Image");
    const without = await pdf("--layer", "Soft", "--no-pictures-inside");
    expect(without.out).toContain("Soft: soft shadow, left out");
    expect(unpacked(without.bytes)).not.toContain("/Subtype /Image");
  });

  it("says once that SVG and PDF have no links when the chosen layers hold them", async () => {
    const source = design();
    const stored = JSON.parse(fs.readFileSync(source, "utf8")) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    stored.manifest.pages[0]!.nodes[1]!.link = { to: "https://example.org/" };
    fs.writeFileSync(source, JSON.stringify(stored));
    const out = path.join(dir, "linked.pdf");
    const result = await run(source, "--layer", "Card", "--out", out);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("SVG and PDF have no links.");
    expect(result.out.split("SVG and PDF have no links.").length - 1).toBe(1);
  });
});
