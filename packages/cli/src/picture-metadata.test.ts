// V5-F14: a picture holds drawn pixels, so nothing a photo carried beside them leaves with it; the turn its
// EXIF asks for is in the pixels.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, fromJson, packArchive } from "@layouthero/core";
import { main } from "./index";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-meta-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
const layer = (name: string, kind: string, parent: string | null, [width, height]: number[], rgb: number[], children: string[], asset: string | null = null) => ({
  id: id(name), kind, name, parent_id: parent ? id(parent) : null, children: children.map(id), visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 }, asset_ref: asset, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x: 0, y: 0, width, height, rotation: 0 },
});
const design = (nodes: unknown[]) => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Photo",
    created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z", active_branch: null, revision: 1,
    pages: [{ id: id("home"), name: "Home", ordered_root_ids: [id("screen")], nodes }],
  },
  tokens: [],
  components: [],
});

const ascii = (text: string) => [...Buffer.from(text, "latin1")];
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
/** EXIF that asks for a turn (6: a quarter clockwise; 1: none), with words after it that must not leave. */
const exif = (turn: number) => segment(0xe1, [...ascii("Exif\0\0"), ...ascii("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0, ...ascii("SECRET-PLACE")]);
const XMP = segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude='SECRET-XMP'/>"));
const IPTC = segment(0xed, ascii("Photoshop 3.0\x008BIMSECRET-IPTC"));
const COMMENT = segment(0xfe, ascii("SECRET-COMMENT"));

/** A 40 × 20 JPEG, left half black and right half white, that carries all of the above. */
async function photo(turn = 6): Promise<Uint8Array> {
  const file = path.join(dir, "half.json");
  fs.writeFileSync(file, JSON.stringify(design([
    layer("screen", "frame", null, [40, 20], [255, 255, 255], ["dark"]),
    layer("dark", "rect", "screen", [20, 20], [0, 0, 0], []),
  ])));
  const out = path.join(dir, "half.jpg");
  expect(await main(["picture", file, "--layer", "screen", "--quality", "100", "--out", out])).toBe(0);
  const plain = fs.readFileSync(out);
  return new Uint8Array([...plain.subarray(0, 2), ...exif(turn), ...XMP, ...IPTC, ...COMMENT, ...plain.subarray(2)]);
}

/** A design of one photo on a red frame, as a project file. */
async function project(bytes: Uint8Array): Promise<string> {
  const ref = createHash("sha256").update(bytes).digest("hex");
  const raw = path.join(dir, "raw.json");
  fs.writeFileSync(raw, JSON.stringify(design([
    layer("screen", "frame", null, [20, 40], [255, 0, 0], ["photo"]),
    layer("photo", "image", "screen", [20, 40], [0, 0, 0], [], ref),
  ])));
  const entry = { sha256: ref, mime_type: "image/jpeg", byte_size: bytes.length, dimensions: { width: 20, height: 40 } };
  const packed = await packArchive({ document: fromJson(fs.readFileSync(raw, "utf8")), assets: { [ref]: bytes }, manifest: { assets: { [ref]: entry } } } as never);
  if (!packed.ok) throw new Error(packed.errors.join("; "));
  const file = path.join(dir, "photo.lhproj");
  fs.writeFileSync(file, packed.bytes!);
  return file;
}

describe("a picture of a photo", () => {
  // A PDF holds an upright JPEG as it is, so what is beside its pixels must be taken off; a turned one is drawn.
  it.each([["upright, held as a JPEG", 1], ["turned, drawn by the engine", 6]])("carries nothing of what the photo had beside its pixels into a PDF: %s", async (_name, turn) => {
    const out = path.join(dir, "photo.pdf");
    expect(await main(["picture", await project(await photo(turn)), "--layer", "screen", "--out", out])).toBe(0);
    const written = fs.readFileSync(out).toString("latin1");
    for (const word of ["SECRET", "Exif", "xap", "XMP", "Photoshop"]) expect(written).not.toContain(word);
    expect(written.includes("/DCTDecode")).toBe(turn === 1);
  });

  it.each(["png", "jpg", "webp", "avif"])("carries nothing of what the photo had beside its pixels: %s", async (format) => {
    const file = await project(await photo());

    const out = path.join(dir, `photo.${format}`);
    expect(await main(["picture", file, "--layer", "screen", "--out", out])).toBe(0);
    const written = fs.readFileSync(out).toString("latin1");
    for (const word of ["SECRET", "Exif", "EXIF", "xap", "XMP", "Photoshop", "tEXt", "iTXt", "eXIf"]) expect(written).not.toContain(word);

    if (format !== "png") return;
    // Turned: the black left half stands on top.
    const { width, height, rgba } = decodePng(fs.readFileSync(out));
    expect([width, height]).toEqual([20, 40]);
    expect(rgba[(5 * width + 10) * 4]).toBeLessThan(40);
    expect(rgba[(35 * width + 10) * 4]).toBeGreaterThan(215);
  });
});
