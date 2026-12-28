// V5-E03 (0.3.10): the bundle carries Japanese and Korean files cut to the letters of what it exports: private
// layers give it none, and a file that cannot be cut is left out with a finding.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CJK_FONTS, cjkFontFile, FORMAT_VERSION, parseId, PINNED_FONT_ID, type Document, type Node } from "@layouthero/core";
import { keepCjkFont } from "@layouthero/renderer";
import { buildExportBundle } from "./exportBundle.ts";
import { readZip } from "./zip.ts";

const [JA] = CJK_FONTS;
const fontsDir = path.resolve(process.cwd(), "public");
const fetched = existsSync(path.join(fontsDir, "fonts", cjkFontFile(JA!)));

const layer = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const words = (characters: string) => ({ text: { characters, font_size: 20, font_id: PINNED_FONT_ID } });

const design = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", active_branch: null, revision: 1, required_features: ["text.cjk.1"],
    pages: [{
      id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("home")],
      nodes: [
        layer("home", "frame", null, { children: [parseId("open"), parseId("secret")] }),
        layer("open", "text", "home", words("公開")),
        layer("secret", "text", "home", { ...words("秘密"), semantic_role: "private" }),
      ],
    }],
  },
  tokens: [], components: [], script_fonts: { cjk: "ja" },
});

/** Whether the format 12 table of the font's `cmap` maps `letter`. */
function maps(font: Uint8Array, letter: string): boolean {
  const data = new DataView(font.buffer, font.byteOffset, font.byteLength);
  let cmap = 0;
  for (let i = 0; i < data.getUint16(4); i += 1) if (String.fromCharCode(...font.subarray(12 + i * 16, 16 + i * 16)) === "cmap") cmap = data.getUint32(20 + i * 16);
  const code = letter.codePointAt(0)!;
  for (let i = 0; i < data.getUint16(cmap + 2); i += 1) {
    const sub = cmap + data.getUint32(cmap + 8 + i * 8);
    if (data.getUint16(sub) !== 12) continue;
    for (let g = 0; g < data.getUint32(sub + 12); g += 1) if (code >= data.getUint32(sub + 16 + g * 12) && code <= data.getUint32(sub + 20 + g * 12)) return true;
  }
  return false;
}

afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!fetched)("a bundle of a design with Japanese letters (needs the fetched files)", () => {
  const bundle = async () => {
    const built = await buildExportBundle(design(), {});
    if (!built.ok) throw new Error(built.error);
    return built.files;
  };

  // The order matters: once a file is kept, this thread has it.
  it("leaves out a file it cannot cut, and says so", async () => {
    const [, bold] = CJK_FONTS;
    const boldDesign = design();
    boldDesign.manifest.pages[0]!.nodes[1]!.text!.font_id = "inter-bold-4.0";
    keepCjkFont(bold!, new Uint8Array(100));
    const built = await buildExportBundle(boldDesign, {}, undefined, undefined, async () => new Map());
    expect(built.ok && built.value.files.filter((file) => file.path.endsWith(".otf"))).toEqual([]);
    expect(built.ok && built.value.diagnostics.map((entry) => entry.ruleId)).toContain("CJK_FONT_NOT_EMBEDDED");
  });

  it("carries the file cut to the letters that leave, with its license", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(new Uint8Array(readFileSync(path.join(fontsDir, url.slice(1)))))));
    const built = await buildExportBundle(design(), {}, undefined, undefined, async () => new Map());
    if (!built.ok) throw new Error(built.error);
    // Every package takes the same files: the pages, and the zip of each kind.
    for (const name of ["web-bundle.zip", "react-project.zip", "tailwind.zip"]) {
      const entries = readZip(built.value.files.find((entry) => entry.path.endsWith(name))!.bytes!);
      const file = entries.find((entry) => entry.path.endsWith(`fonts/${cjkFontFile(JA!)}`))!;
      expect(file.bytes.byteLength, name).toBeLessThan(600_000);
      expect([..."公開秘密"].map((letter) => maps(file.bytes, letter)), name).toEqual([true, true, false, false]);
      expect(new TextDecoder().decode(entries.find((entry) => entry.path.endsWith("fonts/LICENSE.txt"))!.bytes), name).toMatch(/cjk-ja-400-[0-9a-f]+\.otf[\s\S]*SIL OPEN FONT LICENSE/);
    }
    expect(built.value.files.find((entry) => entry.path === "index.html")!.text).toContain('lang="ja"');
  }, 60_000);
});
