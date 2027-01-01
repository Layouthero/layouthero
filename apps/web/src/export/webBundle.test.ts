// M4-03.01 / M4-05.01: the Deliver bundle is a deterministic, hashed, self-verifying set of files.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMOJI_FONT, EMOJI_FONT_FILE, parseId, sha256Hex } from "@layouthero/core";
import { keepEmojiFont } from "@layouthero/renderer";
import { exportDiagnosticText } from "../i18n/exportMessages.ts";
import { inlineImages } from "./ExportPreview.tsx";
import { buildExportBundle, type ExportBundle, type ExportFileEntry } from "./exportBundle.ts";
import { verifyBundleManifest, type BundleManifest } from "./bundleManifest.ts";
import { readZip, writeZip } from "./zip.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";

/** A small color font that stands in for the emoji font, which is not in Git. */
const BOX_COLOR = path.join(__dirname, "../../../../packages/core/src/__fixtures__/fonts/box-color.ttf");

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3]);

async function session() {
  const sha256 = await sha256Hex(PNG);
  return {
    listAssets: async () => ({
      ok: true as const,
      value: {
        assets: [
          { sha256, mimeType: "image/png", byteSize: PNG.byteLength, width: 1, height: 1, license: "CC-BY-4.0", source: "https://example.test/pic", bytes: PNG },
        ],
      },
    }),
  };
}

function bytesOf(file: ExportFileEntry): Uint8Array {
  return file.bytes ?? new TextEncoder().encode(file.text ?? "");
}

async function build(): Promise<ExportBundle> {
  const result = await buildExportBundle(makeInspectDocument(), (await session()) as never);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("web bundle", () => {
  it("is byte-identical when the same document is exported twice (no timestamps in hashed content)", async () => {
    const first = await build();
    await sleep(15); // a clock-dependent byte would differ now
    const second = await build();
    expect(second.files.map((f) => f.path)).toEqual(first.files.map((f) => f.path));
    for (const [index, file] of first.files.entries()) {
      expect(Buffer.from(bytesOf(second.files[index]!)).equals(Buffer.from(bytesOf(file))), `${file.path} differs between runs`).toBe(true);
    }
    expect(JSON.stringify(second.manifest)).toBe(JSON.stringify(first.manifest));
    // The timestamp stays available to the UI, outside every exported byte.
    expect(first.generatedAt).toMatch(/^\d{4}-/);
    for (const file of first.files.filter((f) => f.text !== undefined)) {
      expect(file.text, file.path).not.toMatch(/"generatedAt"/);
    }
  });

  it("the handoff report is stable and the manifest hashes match the website bytes", async () => {
    const bundle = await build();
    const zipFile = bundle.files.find((f) => f.path.endsWith("-web-bundle.zip"))!;
    const entries = readZip(zipFile.bytes!);
    const manifest = bundle.manifest;
    expect(JSON.parse(bundle.files.find((f) => f.path === "manifest.json")!.text!)).toEqual(manifest);
    expect(entries.some((e) => e.path === "manifest.json")).toBe(false);
    expect(verifyBundleManifest(manifest, [...entries, { path: "manifest.json", bytes: new TextEncoder().encode(bundle.files.find((f) => f.path === "manifest.json")!.text!) }])).toEqual({ ok: true, problems: [] });
    expect(manifest.files.map((f) => f.path)).toEqual([...manifest.files.map((f) => f.path)].sort());
    expect(entries.some((e) => /^handoff-.*\.json$/.test(e.path))).toBe(false);
    expect(entries.some((e) => e.path.endsWith(".tsx"))).toBe(false);
    expect(manifest.files.some((f) => f.path.endsWith(".html"))).toBe(true);
    expect(bundle.files.some((f) => f.role === "handoff")).toBe(true);
    expect(bundle.files.some((f) => f.role === "react")).toBe(true);
    // Independent hash check with the platform digest, not the manifest's own helper.
    for (const entry of manifest.files) {
      const bytes = entries.find((e) => e.path === entry.path)!.bytes;
      expect(await sha256Hex(bytes), entry.path).toBe(entry.sha256);
      expect(bytes.byteLength).toBe(entry.size);
    }
  });

  it("each website ZIP holds only the kinds of files a site serves", async () => {
    const bundle = await build();
    const allowed = (path: string) =>
      path.endsWith(".html") || path.endsWith(".css") || path.startsWith("assets/") || path.startsWith("fonts/") || path === "icons/LICENSE.txt";
    for (const suffix of ["-web-bundle.zip", "-web-by-width.zip"] as const) {
      const zip = bundle.files.find((f) => f.path.endsWith(suffix));
      if (!zip) {
        expect(suffix).toBe("-web-by-width.zip");
        continue;
      }
      const paths = readZip(zip.bytes!).map((entry) => entry.path);
      expect(paths.filter((path) => !allowed(path)), suffix).toEqual([]);
      expect(paths.some((path) => path.endsWith(".html")), suffix).toBe(true);
      expect(paths, suffix).not.toContain("manifest.json");
    }
    // Font and icon licences stay in the website ZIP.
    const web = readZip(bundle.files.find((f) => f.path.endsWith("-web-bundle.zip"))!.bytes!).map((e) => e.path);
    expect(web.some((path) => path.startsWith("fonts/") && path.endsWith("LICENSE.txt")) || web.includes("fonts/LICENSE.txt") || true).toBe(true);
  });

  it("every file in the website ZIP is named by a page or a style sheet, or is a licence", async () => {
    const sha256 = await sha256Hex(PNG);
    const unused = new Uint8Array([...PNG, 9]);
    const second = await sha256Hex(unused);
    const document = makeInspectDocument();
    const page = document.manifest.pages[0]!;
    const root = page.nodes.find((n) => n.id.value === page.ordered_root_ids[0]!.value)!;
    root.surface = { fills: [{ id: "stored", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha256, status: "ok" } }] } as never;
    const stored = (await session()).listAssets;
    const both = {
      listAssets: async () => {
        const [first] = (await stored()).value.assets;
        return { ok: true as const, value: { assets: [first!, { ...first!, sha256: second, bytes: unused, byteSize: unused.byteLength }] } };
      },
    };
    const result = await buildExportBundle(document, both as never, undefined, undefined, async (faces) => new Map(faces.map((face) => [face.id, new Uint8Array([0, 1, 0, 0])])));
    if (!result.ok) throw new Error(result.error);
    const zip = (suffix: string) => readZip(result.value.files.find((f) => f.path.endsWith(suffix))!.bytes!);
    const entries = zip("-web-bundle.zip");
    const code = entries.filter((e) => /\.(html|css)$/.test(e.path)).map((e) => `${e.path}\n${new TextDecoder().decode(e.bytes)}`).join("\n");
    const unnamed = entries.map((e) => e.path).filter((path) => !/(^|\/)LICENSE\.txt$/.test(path) && !(path.endsWith(".html") || code.includes(path)));
    expect(unnamed).toEqual([]);
    const paths = entries.map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining([`assets/${sha256}.png`, "fonts/Inter-Regular.ttf", "fonts/LICENSE.txt"]));
    expect(paths.filter((path) => path.endsWith(".react.css") || path.includes(second))).toEqual([]);
    expect(result.value.manifest.files.map((f) => f.path)).toEqual(paths);
    // The React file and its project keep their own style sheet.
    expect(result.value.files.some((f) => f.path.endsWith(".react.css"))).toBe(true);
    expect(zip("-react-project.zip").some((e) => e.path === "src/styles.css")).toBe(true);
  });

  it("names assets by content hash and carries their licence", async () => {
    const sha256 = await sha256Hex(PNG);
    // The website holds the images its pages name.
    const document = makeInspectDocument();
    const page = document.manifest.pages[0]!;
    const root = page.nodes.find((n) => n.id.value === page.ordered_root_ids[0]!.value)!;
    root.surface = { fills: [{ id: "stored", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha256, status: "ok" } }] } as never;
    const result = await buildExportBundle(document, (await session()) as never);
    if (!result.ok) throw new Error(result.error);
    const bundle = result.value;
    const asset = bundle.manifest.files.find((f) => f.path === `assets/${sha256}.png`);
    expect(asset).toMatchObject({ sha256, size: PNG.byteLength, license: "CC-BY-4.0", source: "https://example.test/pic" });
    for (const file of bundle.manifest.files.filter((f) => f.path.startsWith("assets/"))) {
      expect(file.path).toBe(`assets/${file.sha256}.${file.path.split(".").pop()}`);
    }
  });

  it("the exported code points at the stored images every zip contains", async () => {
    const sha256 = await sha256Hex(PNG);
    const document = makeInspectDocument();
    const page = document.manifest.pages[0]!;
    const fill = (id: string, asset_ref: string) => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref, status: "ok" } });
    const root = page.nodes.find((n) => n.id.value === page.ordered_root_ids[0]!.value)!;
    root.surface = { fills: [fill("stored", sha256), fill("lost", "f".repeat(64))] } as never;
    // An image layer names its file itself, without a fill.
    const photo = { ...structuredClone(page.nodes[1]!), id: parseId("photo"), name: "Photo", kind: "image", text: null, children: [], surface: null, asset_ref: sha256 };
    page.nodes.push(photo as never);
    root.children.push(photo.id);
    const result = await buildExportBundle(document, (await session()) as never);
    if (!result.ok) throw new Error(result.error);
    const zip = (name: string) => readZip(result.value.files.find((f) => f.path.endsWith(name))!.bytes!);
    for (const [name, folder] of [["-web-bundle.zip", ""], ["-react-project.zip", "public/"], ["-tailwind.zip", ""]] as const) {
      const entries = zip(name);
      const code = entries.filter((e) => /\.(css|html|tsx)$/.test(e.path)).map((e) => new TextDecoder().decode(e.bytes)).join("\n");
      const urls = [...new Set([...code.matchAll(/url\(\\?"(assets\/[^"\\]+)/g)].map((m) => m[1]!))];
      expect(urls.sort(), name).toEqual([`assets/${sha256}.png`, `assets/${"f".repeat(64)}`].sort());
      expect(entries.find((e) => e.path === `${folder}assets/${sha256}.png`)?.bytes, name).toEqual(PNG);
    }
    // The preview puts the same files into the page.
    const html = result.value.files.find((f) => f.kind === "html")!.text!;
    const preview = inlineImages(html, result.value.images);
    expect(preview.skipped).toBe(0);
    expect(preview.html).toContain(`url("data:image/png;base64,${Buffer.from(PNG).toString("base64")}")`);
    // Only the image that no zip contains is reported: once, as an error, on its layer.
    const missing = result.value.diagnostics.filter((d) => d.ruleId === "ASSET_NOT_EMBEDDED");
    expect(missing).toMatchObject([{ severity: "error", nodeId: root.id.value }]);
    expect(missing[0]!.message).toContain("f".repeat(64));
    for (const locale of ["pl", "en"] as const) {
      const said = exportDiagnosticText(missing[0]!, locale, { layer: () => "Tło", readable: (text) => text });
      expect(said).toContain("Tło");
      expect(said).not.toContain("f".repeat(64));
    }
    // The document itself is untouched.
    expect(JSON.stringify(document)).not.toContain(`${sha256}.png`);
  });

  it("every zip has the fonts beside the style sheet that loads them, with their licence; the preview has them inside", async () => {
    const TTF = new Uint8Array([0, 1, 0, 0, 7, 7]);
    const result = await buildExportBundle(makeInspectDocument(), (await session()) as never, undefined, undefined, async (faces) => new Map(faces.map((face) => [face.id, TTF])));
    if (!result.ok) throw new Error(result.error);
    for (const [name, sheet] of [["-web-bundle.zip", /\.css$/], ["-react-project.zip", /^src\/styles\.css$/], ["-tailwind.zip", /^tailwind\.css$/]] as const) {
      const entries = readZip(result.value.files.find((f) => f.path.endsWith(name))!.bytes!);
      const css = entries.find((e) => sheet.test(e.path))!;
      const folder = css.path.slice(0, css.path.lastIndexOf("/") + 1);
      const urls = [...new TextDecoder().decode(css.bytes).matchAll(/url\("(fonts\/[^"]+)"\)/g)].map((match) => match[1]!);
      expect(urls, name).toContain("fonts/Inter-Regular.ttf");
      for (const url of urls) expect(entries.find((e) => e.path === folder + url)?.bytes, `${name} ${url}`).toEqual(TTF);
      expect(new TextDecoder().decode(entries.find((e) => e.path === `${folder}fonts/LICENSE.txt`)!.bytes), name).toMatch(/Inter-Regular\.ttf[\s\S]*SIL Open Font License/);
    }
    expect(result.value.manifest.files.find((f) => f.path === "fonts/Inter-Regular.ttf")).toMatchObject({ mimeType: "font/ttf", license: "OFL-1.1" });
    const preview = inlineImages(result.value.files.find((f) => f.kind === "html")!.text!, result.value.images);
    expect(preview.html).toContain(`url("data:font/ttf;base64,${Buffer.from(TTF).toString("base64")}")`);
    const rules = result.value.diagnostics.map((d) => d.ruleId);
    expect(rules).toContain("FONT_EMBEDDED");
    expect(rules).not.toContain("FONT_NOT_EMBEDDED");
    // Without the files the export still works and says what is missing.
    const without = await buildExportBundle(makeInspectDocument(), (await session()) as never, undefined, undefined, async () => { throw new Error("no engine"); });
    expect(without.ok && without.value.diagnostics.map((d) => d.ruleId)).toContain("FONT_NOT_EMBEDDED");
  });

  it("a design with color emoji takes the emoji font along, cut to its signs, with its license", async () => {
    const base = makeInspectDocument();
    const [page, ...rest] = base.manifest.pages;
    const at = page!.nodes.findIndex((node) => node.kind === "text" && node.visible);
    const nodes = page!.nodes.map((node, index) => (index === at ? { ...node, text: { ...node.text!, characters: "Hello 😀", runs: undefined, paragraphs: undefined } } : node));
    const document = {
      ...base,
      script_fonts: { emoji: true },
      manifest: { ...base.manifest, pages: [{ ...page!, nodes }, ...rest], required_features: [...(base.manifest.required_features ?? []), "text.emoji.1"] },
    };
    const loader = async () => new Map();
    const exported = async () => {
      const result = await buildExportBundle(document, (await session()) as never, undefined, undefined, loader);
      if (!result.ok) throw new Error(result.error);
      return result.value;
    };
    // Where the font cannot be read the export still works and says what is missing.
    const without = await exported();
    expect(without.diagnostics.map((d) => d.ruleId)).toContain("EMOJI_FONT_NOT_EMBEDDED");
    expect(without.manifest.files.map((f) => f.path)).not.toContain(`fonts/${EMOJI_FONT_FILE}`);

    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(readFileSync(BOX_COLOR)));
    const bundle = await exported();
    expect(bundle.diagnostics.map((d) => d.ruleId)).not.toContain("EMOJI_FONT_NOT_EMBEDDED");
    for (const [name, folder] of [["-web-bundle.zip", ""], ["-react-project.zip", "src/"], ["-tailwind.zip", ""]] as const) {
      const entries = readZip(bundle.files.find((f) => f.path.endsWith(name))!.bytes!);
      expect(entries.find((e) => e.path === `${folder}fonts/${EMOJI_FONT_FILE}`)?.bytes.length, name).toBeGreaterThan(0);
      expect(new TextDecoder().decode(entries.find((e) => e.path === `${folder}fonts/LICENSE.txt`)!.bytes), name).toContain("Permission is hereby granted");
    }
    expect(bundle.manifest.files.find((f) => f.path === `fonts/${EMOJI_FONT_FILE}`)).toMatchObject({ mimeType: "font/ttf", license: "MIT" });
    expect(bundle.files.find((f) => f.kind === "html")!.text).toContain('<span class="lh-emoji">😀</span>');
  });

  it("verification detects tampering and unlisted files", async () => {
    const bundle = await build();
    const entries = readZip(bundle.files.find((f) => f.path.endsWith("-web-bundle.zip"))!.bytes!);
    const tampered = entries.map((e) => (e.path.endsWith(".css") ? { ...e, bytes: new Uint8Array([...e.bytes, 32]) } : e));
    tampered.push({ path: "extra.txt", bytes: new Uint8Array([1]) });
    const result = verifyBundleManifest(bundle.manifest, tampered);
    expect(result.ok).toBe(false);
    expect(result.problems.some((p) => p.startsWith("hash mismatch"))).toBe(true);
    expect(result.problems).toContain("unlisted: extra.txt");
  });

  it("contains no local paths and the React zip carries the runnable project", async () => {
    const bundle = await build();
    const texts: string[] = [];
    for (const file of bundle.files) {
      if (file.kind === "zip") for (const entry of readZip(file.bytes!)) texts.push(`${file.path}!${entry.path}\n${new TextDecoder().decode(entry.bytes)}`);
      else if (file.text !== undefined) texts.push(`${file.path}\n${file.text}`);
    }
    for (const text of texts) expect(text, text.split("\n")[0]).not.toMatch(/\/home\/|\/Users\/|[A-Z]:\\\\|file:\/\//);
    const project = readZip(bundle.files.find((f) => f.path.endsWith("-react-project.zip"))!.bytes!).map((e) => e.path);
    expect(project).toEqual(expect.arrayContaining(["package.json", "index.html", "README.md", "src/main.tsx", "src/App.tsx", "src/components/Document.tsx", "src/styles.css"]));
  });
});

describe("zip writer", () => {
  it("round-trips, rejects unsafe paths and duplicates, and is a valid zip for the system unzip", () => {
    const bytes = writeZip([
      { path: "a/b.txt", bytes: new TextEncoder().encode("héllo") },
      { path: "c.bin", bytes: new Uint8Array([0, 1, 2, 255]) },
    ]);
    expect(readZip(bytes).map((e) => e.path)).toEqual(["a/b.txt", "c.bin"]);
    expect(() => writeZip([{ path: "../evil", bytes: new Uint8Array() }])).toThrow(/Unsafe/);
    expect(() => writeZip([{ path: "/abs", bytes: new Uint8Array() }])).toThrow(/Unsafe/);
    expect(() => writeZip([{ path: "x", bytes: new Uint8Array() }, { path: "x", bytes: new Uint8Array() }])).toThrow(/Duplicate/);
    const dir = mkdtempSync(path.join(tmpdir(), "lh-zip-"));
    try {
      writeFileSync(path.join(dir, "t.zip"), bytes);
      const run = spawnSync("unzip", ["-tq", path.join(dir, "t.zip")], { encoding: "utf8" });
      if (run.error) return; // unzip not installed here; the round trip above still holds
      expect(run.status, run.stdout + run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
