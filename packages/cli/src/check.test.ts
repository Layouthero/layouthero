// X.20: `layouthero check` on the repository's own example, drawn by the real engine.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fromJson, packArchive } from "@layouthero/core";
import { openRustRenderer, type RustRenderer } from "@layouthero/renderer";
import type { ApprovalTerminal } from "./approvals";
import { runApproveBaseline } from "./check";
import { main } from "./index";
import { decodePng, encodePng } from "./png";

// Real browsers, a compiler or many drawn pictures: on a busy machine more than the default 5 s.
vi.setConfig({ testTimeout: 60_000 });

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const example = path.join(root, "examples/design-check");
let dir: string;
let baseline: string;
let engine: RustRenderer;

beforeAll(async () => {
  engine = await openRustRenderer(new Uint8Array(fs.readFileSync(path.join(root, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
});
afterAll(() => engine.dispose());
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-check-"));
  baseline = path.join(dir, "baseline");
  fs.cpSync(path.join(example, "baseline"), baseline, { recursive: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const original = (): any => JSON.parse(fs.readFileSync(path.join(example, "design.json"), "utf8"));
/** The example with one token changed: `color.blue`, which `color.accent` is an alias of. */
function changed(): any {
  const document = original();
  document.tokens.find((token: any) => token.name === "color.blue").value = "#b3261e";
  document.manifest.revision += 1;
  return document;
}
let runs = 0;
async function check(document: any, ...more: string[]): Promise<{ code: number; out: string; report: any; files: string[] }> {
  const file = path.join(dir, `design-${(runs += 1)}.json`);
  fs.writeFileSync(file, JSON.stringify(document));
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const out = path.join(dir, `out-${runs}`);
  const code = await main(["check", file, "--baseline", baseline, "--out", out, ...more]);
  const written = fs.existsSync(out);
  return { code, out: lines.join("\n"), report: written ? JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8")) : null, files: written ? fs.readdirSync(out) : [] };
}
const content = (): string => fs.readdirSync(baseline).sort().map((name) => `${name} ${fs.readFileSync(path.join(baseline, name)).toString("base64")}`).join("\n");
function terminal(answer: (phrase: string) => string, interactive = true): ApprovalTerminal & { lines: string[] } {
  const lines: string[] = [];
  return { lines, interactive, print: (line) => void lines.push(line), ask: async (question) => answer(/"(approve [0-9a-f]{8})"/.exec(question)![1]!) };
}
const approve = (document: any, person: ApprovalTerminal) => runApproveBaseline({ document, assets: {}, engine }, ["--baseline", baseline, "--by", "Ada Example"], person);

describe("X.20 design check", () => {
  it("passes on the committed example", async () => {
    const result = await check(original());
    expect(result).toMatchObject({ code: 0, report: { status: "same", unchanged_screens: 3, tokens: [], screens: [] }, files: ["report.json", "report.md"] });
  });

  it("one changed token: the report names the token and the two screens that use it, and nothing is approved by itself", async () => {
    const before = content();
    const { code, out, report, files } = await check(changed());
    expect(code).toBe(2);
    expect(report.tokens).toEqual([{ id: "tok-blue", name: "color.blue", before: '"#2747d9"', after: '"#b3261e"' }]);
    expect(report.screens.map((screen: any) => [screen.page, screen.frame, screen.change])).toEqual([["Shop", "Home", "changed"], ["Shop", "Checkout", "changed"]]);
    expect(report.screens.every((screen: any) => screen.changed_pixels > 1000)).toBe(true);
    expect(report.unchanged_screens).toBe(1);
    expect(out).toContain("| Shop | Home | 390 px | changed,");
    expect(files.filter((name) => name.endsWith(".png"))).toHaveLength(6);
    expect(content()).toBe(before);
  });

  it("changes the approved pictures only after a person types the phrase", async () => {
    const before = content();
    expect(await approve(changed(), terminal(() => "yes"))).toBe(false);
    await expect(approve(changed(), terminal((phrase) => phrase, false))).rejects.toThrow("NOT_INTERACTIVE");
    expect((await check(changed(), "--approve", "--yes")).code).toBe(2);
    expect(content()).toBe(before);

    const person = terminal((phrase) => phrase);
    expect(await approve(changed(), person)).toBe(true);
    expect(person.lines.join("\n")).toContain("| color.blue |");
    expect((await check(changed())).code).toBe(0);
    const inCi = await check(changed(), "--previous", path.join(example, "baseline"));
    expect(inCi.report.baseline).toMatchObject({ approved_by: "Ada Example", changed_in_this_version: true, problems: [] });
    expect(inCi.out).toContain("The approved pictures themselves changed in this version; approved by Ada Example");
    expect((await check(original())).report.status).toBe("changed");
  });

  it("does not accept pictures or values replaced without approval", async () => {
    const picture = path.join(baseline, fs.readdirSync(baseline).find((name) => name.endsWith(".png"))!);
    const good = fs.readFileSync(picture);
    const { width, height, rgba } = decodePng(good);
    rgba[0] = rgba[0]! ^ 255;
    fs.writeFileSync(picture, encodePng({ width, height, rgba }));
    const replaced = await check(original());
    expect(replaced).toMatchObject({ code: 2, report: { status: "baseline-not-approved" } });
    expect(replaced.out).toContain("was replaced without approval");

    fs.writeFileSync(picture, good);
    const file = path.join(baseline, "baseline.json");
    const json = JSON.parse(fs.readFileSync(file, "utf8"));
    json.tokens[0].value = "#b3261e";
    fs.writeFileSync(file, JSON.stringify(json));
    expect((await check(changed())).report.baseline.problems).toContain("baseline.json was edited by hand");
  });

  it("does not read through links, replace foreign files or approve what changed meanwhile", async () => {
    await expect(approve(changed(), terminal((phrase) => {
      fs.appendFileSync(path.join(baseline, "baseline.json"), " ");
      return phrase;
    }))).rejects.toThrow("changed while you were reading");
    fs.writeFileSync(path.join(baseline, "notes.txt"), "mine");
    await expect(approve(changed(), terminal((phrase) => phrase))).rejects.toThrow("notes.txt in the baseline folder is not part of a baseline");
    expect(fs.readFileSync(path.join(baseline, "notes.txt"), "utf8")).toBe("mine");
    const outside = path.join(dir, "outside.json");
    fs.renameSync(path.join(baseline, "baseline.json"), outside);
    fs.symlinkSync(outside, path.join(baseline, "baseline.json"));
    expect(await check(original())).toMatchObject({ code: 1, report: null });
    baseline = path.join(dir, "none");
    expect((await check(original())).report).toMatchObject({ status: "no-baseline", screens: [{ change: "added" }, { change: "added" }, { change: "added" }] });
  });

  /** A `.lhproj` with the example's home screen and image layers on it, one per given file. */
  async function withImages(files: Record<string, Uint8Array>): Promise<{ file: string; document: any }> {
    const document = original();
    const page = document.manifest.pages[0];
    const home = page.nodes.find((node: any) => node.id.value === page.ordered_root_ids[0].value);
    const assets: Record<string, Uint8Array> = {};
    const entries: Record<string, object> = {};
    Object.entries(files).forEach(([name, bytes], index) => {
      const ref = createHash("sha256").update(bytes).digest("hex");
      assets[ref] = bytes;
      entries[ref] = { sha256: ref, dimensions: { width: 4, height: 4 }, mime_type: name === "Logo" ? "image/svg+xml" : "image/png", byte_size: bytes.length, original_name: `${name}.img` };
      const id = { value: `picture-${index}` };
      page.nodes.push({ ...structuredClone(home), id, name, kind: "image", parent_id: null, children: [], layout: { kind: "none" }, size_mode: ["fixed", "fixed"], paint: { kind: "none" }, surface: undefined, token_bindings: undefined, asset_ref: ref, geometry: { x: 0, y: index * 40, width: 60, height: 40, rotation: 0 } });
      page.ordered_root_ids.push(id);
    });
    const packed = await packArchive({ document: fromJson(JSON.stringify(document)), assets, manifest: { assets: entries } } as never);
    if (!packed.ok) throw new Error(packed.errors.join("; "));
    const file = path.join(dir, `images-${(runs += 1)}.lhproj`);
    fs.writeFileSync(file, packed.bytes!);
    return { file, document };
  }
  async function checkFile(file: string): Promise<{ code: number; out: string; report: any; picture: (frame: string) => ReturnType<typeof decodePng> }> {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
    vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
    const out = path.join(dir, `out-${(runs += 1)}`);
    const code = await main(["check", file, "--baseline", path.join(dir, "none"), "--out", out]);
    if (!fs.existsSync(out)) throw new Error(lines.join("\n"));
    const report = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8"));
    const picture = (frame: string) => {
      const { id } = report.screens.find((screen: any) => screen.frame === frame);
      return decodePng(fs.readFileSync(path.join(out, `${createHash("sha256").update(id).digest("hex").slice(0, 16)}-after.png`)));
    };
    return { code, out: lines.join("\n"), report, picture };
  }
  const red = () => encodePng({ width: 2, height: 2, rgba: new Uint8Array(Array.from({ length: 4 }, () => [220, 10, 20, 255]).flat()) });

  it("a frame that its on/off variable hides is no screen, and one it shows is", async () => {
    const document = original();
    const page = document.manifest.pages[0];
    const id = page.ordered_root_ids[0];
    const frame = page.nodes.find((node: any) => node.id.value === id.value);
    document.tokens.push({ id: { value: "tok-never" }, name: "never", kind: { kind: "boolean" }, value: false, alias: null });
    frame.token_bindings = { ...frame.token_bindings, visible: { value: "tok-never" } };
    const { report } = await check(document);
    expect(report.screens).toContainEqual(expect.objectContaining({ id: `${page.id.value}/${id.value}`, change: "removed" }));
    // Stored hidden and shown by the variable: it is a screen again.
    frame.visible = false;
    document.tokens.at(-1).value = true;
    const shown = await check(document);
    expect(shown.out).not.toContain("removed");
    expect(shown.out).toContain("Unchanged screens: 3");
  });

  it("the pictures contain the image layers of a .lhproj", async () => {
    const { file } = await withImages({ Photo: red() });
    const { report, out, picture } = await checkFile(file);
    const { width, height, rgba } = picture("Photo");
    expect([width, height]).toEqual([60, 40]);
    for (let i = 0; i < rgba.length; i += 4) expect([...rgba.subarray(i, i + 4)]).toEqual([220, 10, 20, 255]);
    expect(report.images_not_drawn).toEqual([]);
    expect(out).not.toContain("Images not in the pictures");
  });

  it("an image the command line cannot draw is named with its reason, never a silent gap", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#0a0"/></svg>');
    const { file, document } = await withImages({ Logo: svg, Photo: red(), Damaged: red().slice(0, 40) });
    const { report, out, picture } = await checkFile(file);
    expect(report.images_not_drawn.map((image: any) => [image.frame, image.layer, image.reason])).toEqual([
      ["Logo", "Logo", "SVG: only the app can draw it, the command line cannot"],
      ["Damaged", "Damaged", "the image file is damaged or of an unknown format"],
    ]);
    expect(out).toContain("| Shop | Logo | Logo | SVG: only the app can draw it, the command line cannot |");
    for (const frame of ["Logo", "Damaged"]) {
      const { rgba } = picture(frame);
      const colours = new Set(Array.from({ length: rgba.length / 4 }, (_, i) => rgba.subarray(i * 4, i * 4 + 4).join()));
      expect(colours.size, `${frame} shows stripes`).toBeGreaterThan(1);
    }
    // A document JSON has no files at all.
    const plain = path.join(dir, "plain.json");
    fs.writeFileSync(plain, JSON.stringify(document));
    const { images_not_drawn } = (await checkFile(plain)).report;
    expect(images_not_drawn.map((image: any) => image.layer)).toEqual(["Logo", "Photo", "Damaged"]);
    expect(new Set(images_not_drawn.map((image: any) => image.reason))).toEqual(new Set(["the image is not in the design file"]));
  });
});
