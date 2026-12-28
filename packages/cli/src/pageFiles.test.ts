// The files an exported page asks for are written with it: the images of a .lhproj and the fonts of the engine.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, packArchive, parseId, sha256HexSync, type AssetManifest } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { openRustRenderer } from "@layouthero/renderer";
import { readValidDesign } from "./designFile";
import { main } from "./index";
import { pageFiles } from "./pageFiles";
import { encodePng } from "./png";

const PICTURE = encodePng({ width: 8, height: 6, rgba: new Uint8Array(8 * 6 * 4).fill(200) });
const HASH = sha256HexSync(PICTURE);
const MISSING = "f".repeat(64);
const node = (id: string, extra: object = {}) => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const text = (characters: string) => ({ characters, typography_token: null, font_id: "inter-regular-4.0", font_size: 16 });
const makeDoc = (nodes: ReturnType<typeof node>[]) => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "Shop", created_at: "2026-12-23T00:00:00Z", updated_at: "2026-12-23T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes, ordered_root_ids: nodes.map((item) => item.id) }],
    active_branch: null, revision: 4,
  },
  tokens: [], components: [],
});
const manifest: AssetManifest = { assets: { [HASH]: { sha256: HASH, mime_type: "image/png", byte_size: PICTURE.byteLength, dimensions: { width: 8, height: 6 } } } };

let dir: string;
let out: string[];
let errors: string[];
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-page-")));
  out = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void errors.push(String(line)));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const design = async () => {
  const file = path.join(dir, "Shop.lhproj");
  const nodes = [node("photo", { kind: "image", asset_ref: HASH }), node("title", { kind: "text", text: text("Welcome") })];
  const packed = await packArchive({ document: makeDoc(nodes) as never, assets: { [HASH]: PICTURE }, manifest });
  expect(packed.errors).toEqual([]);
  fs.writeFileSync(file, packed.bytes!);
  return file;
};
const run = async (args: string[]) => {
  out.length = 0;
  const code = await main(args);
  expect(errors.filter((line) => line.startsWith("Error"))).toEqual([]);
  return { code, report: JSON.parse(out.join("\n")) as { diagnostics: Array<{ ruleId: string }>; fileCount: number } };
};
const read = (folder: string) => (fs.readdirSync(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name))).sort();
/** Every address a page or style sheet asks for, as a path from the folder. */
const asked = (folder: string) => new Set(read(folder).filter((name) => /\.(html|css|tsx)$/.test(name)).flatMap((name) => [...fs.readFileSync(path.join(folder, name), "utf8").matchAll(/(?:assets|fonts)\/[\w.-]+/g)].map((match) => match[0])));

it("export writes the images and the fonts next to the page, under the names the page asks for", async () => {
  const file = await design();
  for (const target of ["html", "react", "tailwind"]) {
    const folder = path.join(dir, target);
    const { code, report } = await run(["export", file, "--target", target, "--out", folder]);
    expect(code, target).toBe(0);
    expect(asked(folder), target).toEqual(new Set([`assets/${HASH}.png`, "fonts/Inter-Regular.ttf"]));
    for (const name of asked(folder)) expect(fs.statSync(path.join(folder, name)).size, `${target} ${name}`).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(folder, `assets/${HASH}.png`)).equals(PICTURE)).toBe(true);
    expect(fs.readFileSync(path.join(folder, "fonts/LICENSE.txt"), "utf8")).toContain("SIL Open Font License");
    expect(report.fileCount).toBe(read(folder).length);
    expect(report.diagnostics.map((entry) => entry.ruleId)).not.toContain("ASSET_NOT_EMBEDDED");
    expect(report.diagnostics.map((entry) => entry.ruleId)).not.toContain("FONT_NOT_EMBEDDED");
  }
});

it("a photo leaves its place behind; one that cannot be read to its end is written as it is, and said", async () => {
  const ascii = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));
  const place = [...ascii("Exif\0\0MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, ...ascii("PLACE-OF-HOME")];
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, place.length + 2, ...place, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0xd9]);
  for (const [bytes, held, rules] of [[photo, false, 0], [photo.slice(0, -2), true, 1]] as const) {
    const hash = sha256HexSync(bytes);
    const packed = await packArchive({
      document: makeDoc([node("photo", { kind: "image", asset_ref: hash })]) as never,
      assets: { [hash]: bytes },
      manifest: { assets: { [hash]: { sha256: hash, mime_type: "image/jpeg", byte_size: bytes.byteLength, dimensions: { width: 8, height: 6 } } } },
    });
    expect(packed.errors).toEqual([]);
    const file = path.join(dir, `Photo-${rules}.lhproj`);
    fs.writeFileSync(file, packed.bytes!);
    const folder = path.join(dir, `photo-${rules}`);
    const { report } = await run(["export", file, "--target", "html", "--out", folder]);
    expect(fs.readFileSync(path.join(folder, `assets/${hash}.jpg`), "latin1").includes("PLACE-OF-HOME")).toBe(held);
    expect(report.diagnostics.filter((entry) => entry.ruleId === "ASSET_PHOTO_DATA")).toHaveLength(rules);
  }
});

it("an image the design does not hold is still named, and so is a font nobody can give", async () => {
  const file = path.join(dir, "doc.json");
  fs.writeFileSync(file, JSON.stringify(makeDoc([node("photo", { kind: "image", asset_ref: MISSING }), node("title", { kind: "text", text: text("Welcome") })])));
  // Without an engine there are no fonts; the export still works, and says what is missing.
  vi.stubEnv("LAYOUTHERO_ENGINE_WASM", "");
  const { report } = await run(["export", file, "--target", "html", "--out", path.join(dir, "html")]);
  expect(report.diagnostics.map((entry) => entry.ruleId)).toEqual(expect.arrayContaining(["ASSET_NOT_EMBEDDED", "FONT_NOT_EMBEDDED"]));
  expect(read(path.join(dir, "html")).some((name) => name.startsWith("assets"))).toBe(false);
});

it("a bundle holds them too, listed with their hashes", async () => {
  const folder = path.join(dir, "bundle");
  await run(["bundle", await design(), "--out", folder]);
  const listed = JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8")).files as Array<{ path: string; sha256: string }>;
  expect(listed.find((entry) => entry.path === `source/assets/${HASH}.png`)?.sha256).toBe(HASH);
  expect(listed.map((entry) => entry.path)).toEqual(expect.arrayContaining(["source/fonts/Inter-Regular.ttf", "source/fonts/LICENSE.txt"]));
  const issues = JSON.parse(fs.readFileSync(path.join(folder, "issues.json"), "utf8")).issues as Array<{ ruleId: string }>;
  expect(issues.map((entry) => entry.ruleId)).not.toContain("ASSET_NOT_EMBEDDED");
});

it("export writes the file of a project font with what was stated about it, and the engine of the command line draws with it", async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "../../core/src/__fixtures__/fonts/box-polish.ttf")));
  const sha = sha256HexSync(bytes);
  const font = { sha256: sha, family: "Box Polish", name: "box-polish.ttf", weight: 400, license: "Bought from Box Type", source: { kind: "file" as const } };
  const title = node("title", { kind: "text", text: { ...text("Zażółć"), font_id: `font:${sha}@400` } });
  const source = { ...makeDoc([title]), fonts: [font], required_features: ["fonts.project.1"] };
  const packed = await packArchive({
    document: source as never,
    assets: { [sha]: bytes },
    manifest: { assets: { [sha]: { sha256: sha, mime_type: "font/ttf", byte_size: bytes.byteLength, dimensions: { width: 0, height: 0 } } } },
  });
  expect(packed.errors).toEqual([]);
  const file = path.join(dir, "Fonts.lhproj");
  fs.writeFileSync(file, packed.bytes!);

  const folder = path.join(dir, "html");
  const { code, report } = await run(["export", file, "--target", "html", "--out", folder]);
  expect(code).toBe(0);
  const written = `fonts/project-${sha.slice(0, 16)}.ttf`;
  expect(asked(folder)).toContain(written);
  expect(fs.readFileSync(path.join(folder, written)).equals(Buffer.from(bytes))).toBe(true);
  expect(fs.readFileSync(path.join(folder, "fonts/LICENSE.txt"), "utf8")).toContain("license Bought from Box Type");
  expect(read(folder).some((name) => name.startsWith("assets"))).toBe(false);
  expect(report.diagnostics.map((entry) => entry.ruleId)).not.toContain("FONT_NOT_EMBEDDED");

  const { document } = await readValidDesign(file);
  const engine = await openRustRenderer(new Uint8Array(fs.readFileSync(path.join(__dirname, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
  try {
    const codes = engine.projectShapes(document, 200, 100).diagnostics.map((item) => item.code);
    expect(codes).not.toContain("FONT_FILE_MISSING");
    expect(codes).not.toContain("FONT_LETTERS_MISSING");
  } finally {
    engine.dispose();
  }
});

it("export begins the page at the layers that stand left of or above the canvas corner", async () => {
  const file = path.join(dir, "Corner.lhproj");
  const card = node("card", { kind: "frame", geometry: { x: -162, y: -129, width: 80, height: 60, rotation: 0 } });
  const packed = await packArchive({ document: makeDoc([card]) as never, assets: {}, manifest: { assets: {} } });
  expect(packed.errors).toEqual([]);
  fs.writeFileSync(file, packed.bytes!);
  for (const target of ["html", "react", "tailwind"]) {
    const folder = path.join(dir, `corner-${target}`);
    await run(["export", file, "--target", target, "--out", folder]);
    const written = read(folder).filter((name) => /\.(html|css|tsx)$/.test(name)).map((name) => fs.readFileSync(path.join(folder, name), "utf8")).join("\n");
    expect(written, target).not.toMatch(/-162|-129/);
  }
});

/** A 2x1 GIF: the first frame red, the second blue. */
const gifFrame = (index: number): number[] => {
  const codes: Array<[number, number]> = [[4, 3], [index, 3], [index, 3], [5, 4]];
  const bits: number[] = [];
  for (const [code, width] of codes) for (let at = 0; at < width; at += 1) bits.push((code >> at) & 1);
  const bytes: number[] = [];
  for (let at = 0; at < bits.length; at += 8) {
    let byte = 0;
    for (let bit = 0; bit < 8 && at + bit < bits.length; bit += 1) byte |= bits[at + bit]! << bit;
    bytes.push(byte);
  }
  return [2, bytes.length, ...bytes, 0];
};
const GIF = new Uint8Array([
  ... "GIF89a".split("").map((char) => char.charCodeAt(0)), 2, 0, 1, 0, 0xf1, 0, 0,
  255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255,
  ...[0, 1].flatMap((index) => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, ...gifFrame(index)]),
  0x3b,
]);
const GIF_HASH = sha256HexSync(GIF);

it("export writes a moving picture with its first frame for reduced motion", async () => {
  const document = makeDoc([node("pic", { kind: "image", asset_ref: GIF_HASH })]) as never as Record<string, unknown>;
  document.animated_pictures = [GIF_HASH];
  const packed = await packArchive({
    document: document as never,
    assets: { [GIF_HASH]: GIF },
    manifest: { assets: { [GIF_HASH]: { sha256: GIF_HASH, mime_type: "image/gif", byte_size: GIF.byteLength, dimensions: { width: 2, height: 1 } } } },
  });
  expect(packed.errors).toEqual([]);
  const file = path.join(dir, "Moving.lhproj");
  fs.writeFileSync(file, packed.bytes!);
  const folder = path.join(dir, "moving-html");
  await run(["export", file, "--target", "html", "--out", folder]);
  const written = read(folder).filter((name) => /\.(html|css)$/.test(name)).map((name) => fs.readFileSync(path.join(folder, name), "utf8")).join("\n");
  expect(written).toContain(`background-image: url("assets/${GIF_HASH}.gif")`);
  expect(written).toMatch(new RegExp(`reduced-motion: reduce\\) \\{\\s*\\.[\\w-]+ \\{\\s*background-image: url\\("assets/${GIF_HASH}-still\\.png"\\)`));
  expect(fs.readFileSync(path.join(folder, `assets/${GIF_HASH}.gif`)).equals(GIF)).toBe(true);
  const still = fs.readFileSync(path.join(folder, `assets/${GIF_HASH}-still.png`));
  expect(still.subarray(1, 4).toString()).toBe("PNG");
});

it("a moving picture without a first frame: the page asks for no file that is not written, and the loss is said", async () => {
  const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, 2, 2, 0x44, 0x0a, 0];
  const gif = new Uint8Array([..."GIF89a"].map((char) => char.charCodeAt(0)).concat([2, 0, 1, 0, 0xf1, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, ...frame, ...frame, 0x3b]));
  const hash = sha256HexSync(gif);
  for (const plays of [true, false]) {
    const document = { ...makeDoc([node("loader", { kind: "image", asset_ref: hash })]), ...(plays ? { animated_pictures: [hash] } : {}) } as never;
    // No engine to draw the first frame with.
    const source = await pageFiles(document, { [hash]: gif }, async () => null);
    const made = exportHtml(source.document, { format: "html", width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, ...source.options });
    const written = source.with(made.files);
    const names = new Set(written.map((file) => file.path));
    const asked = made.files.flatMap((file) => [...file.content.matchAll(/assets\/[\w.-]+/g)].map((match) => match[0]));
    expect(asked).toContain(`assets/${hash}.gif`);
    for (const name of asked) expect(names, name).toContain(name);
    expect(source.findings([]).filter((entry) => entry.ruleId === "ASSET_STILL_MISSING"), String(plays)).toMatchObject([{ severity: "warning" }]);
  }
});
