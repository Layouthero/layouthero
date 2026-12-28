// V5-F14: `layouthero export-assets` and the MCP tool `export_assets`: the files of the export rows, the icons and the
// pictures of a design, with a `manifest.json` that lists them. The command writes to a new ZIP or into a folder and
// never over a file that is there. The tool answers with a ZIP and writes nothing. Hidden layers are left out.
// Private and confidential ones are left out of the command unless it says `--include-private`, and are grey boxes for
// an agent, as in `export_picture`.
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { EXPORT_ZIP_LIMITS, type Document } from "@layouthero/core";
import {
  assetExtensions,
  checkHandOver,
  handOver,
  handOverManifest,
  listAssets,
  MANIFEST_PATH,
  planHandOver,
  writeZip,
  type AssetItem,
  type Audience,
  type HandOverInput,
  type MadeFile,
  type MissingFile,
  type ZipEntry,
} from "@layouthero/export";
import { pictureEncoder } from "@layouthero/export/src/encoders";
import { McpImage, type McpTool } from "@layouthero/mcp";
import { many } from "./args";
import { ownDesign } from "./exportAll";
import { registerImages, type PictureFrom } from "./picture";
import { safeFolder, writeNew } from "./writeFiles";

const NOTHING = "this design has no export rows, icons or pictures to hand over";

/** The keys of the assets a person or agent means, by key, ID or name; all of them when none are named. */
function chosen(items: readonly AssetItem[], only: readonly string[]): Set<string> | undefined {
  if (only.length === 0) return undefined;
  const keys = new Set<string>();
  for (const ref of only) {
    const byKey = items.filter((item) => item.key === ref || item.id === ref);
    const found = byKey.length > 0 ? byKey : items.filter((item) => item.name === ref);
    if (found.length === 0) throw new Error(`no asset is named ${ref}`);
    for (const item of found) keys.add(item.key);
  }
  return keys;
}

function inputOf(from: PictureFrom, only: readonly string[], more: { maxPixels?: number; withhold?: true }, audience: Audience = "others"): HandOverInput & { items: AssetItem[] } {
  const keys = chosen(listAssets(from.document, audience), only);
  const { document, items, files } = planHandOver(from.document, { audience, extensionOf: assetExtensions(from.assets), ...(keys ? { only: keys } : {}) });
  if (files.length === 0) throw new Error(NOTHING);
  return {
    items: keys ? items.filter((item) => keys.has(item.key)) : items,
    document,
    files,
    assets: from.assets,
    renderer: from.engine,
    imageProblem: registerImages(from.engine, from.assets),
    encode: pictureEncoder(from.encoders),
    ...more,
  };
}

const missingLine = (file: MissingFile): string => `missing: ${file.path} (${file.name}): ${file.reason}`;

const lossLines = (files: readonly MadeFile[]): string[] =>
  files.flatMap((file) => (file.losses ?? []).map((loss) => `${file.path}: ${loss.name}: ${loss.what}, ${loss.shapes ? "kept as shapes" : loss.picture ? "as a picture inside" : "left out"}`));

/** Returns false when a file of the list could not be made. */
export async function runExportAssets(from: PictureFrom, args: string[], out: string, print: (line: string) => void): Promise<boolean> {
  // A person's command: without private layers as `picture` is, or all of them.
  const input = inputOf({ ...from, document: ownDesign(from.document, args, print) }, many(args, "--only"), {}, "person");
  const zip = out.toLowerCase().endsWith(".zip");
  // Refused before anything is drawn: an export never replaces a file.
  if (zip) {
    if (existsSync(out)) throw new Error(`${out} already exists; choose another name`);
  } else {
    if (existsSync(out) && !statSync(out).isDirectory()) throw new Error(`${out} is not a folder; give a folder or a name that ends in .zip`);
    const there = [MANIFEST_PATH, ...input.files.map((file) => file.path)].find((path) => existsSync(join(out, path)));
    if (there) throw new Error(`${join(out, there)} already exists; choose another folder`);
  }

  const packed: ZipEntry[] = [];
  const write = (path: string, bytes: Uint8Array): void => {
    if (zip) {
      packed.push({ path, bytes });
      return;
    }
    mkdirSync(out, { recursive: true });
    writeNew(safeFolder(out, path), bytes);
    print(join(out, path));
  };
  const result = await handOver(input, { write, ...(zip ? { limits: EXPORT_ZIP_LIMITS.desktop } : {}) });
  if (!result.ok) throw new Error(result.message);
  for (const file of result.missing) print(missingLine(file));
  for (const line of lossLines(result.files)) print(line);
  if (result.files.length === 0) throw new Error("no file could be made");
  write(MANIFEST_PATH, handOverManifest(result.files, result.missing));
  if (zip) {
    mkdirSync(dirname(out), { recursive: true });
    writeNew(out, writeZip(packed));
    print(`${out}: ${result.files.length} files and ${MANIFEST_PATH}`);
  }
  return result.missing.length === 0;
}

/** An answer to an agent stays small enough to be read. */
const ANSWER_PIXELS = 4096 * 4096;
const ANSWER_LIMITS = { files: EXPORT_ZIP_LIMITS.desktop.files, bytes: 4 * 1024 * 1024 };

/** `export_assets` of `mcp serve`: the ZIP comes back in the answer; no file is written. */
export function exportAssetsTool(from: { document: () => Document; assets: () => Record<string, Uint8Array>; engine: () => Promise<PictureFrom["engine"] | null>; encoders: PictureFrom["encoders"] }): McpTool {
  return {
    name: "export_assets",
    version: "1.0.0",
    description:
      "The files of the export rows, the icons and the pictures of a design, as one ZIP with manifest.json. list_only true answers with the list and writes no ZIP. " +
      "only: keys, IDs or names from that list. Pictures lose their place and camera data. Hidden layers are left out; private and confidential ones have no file and are grey boxes inside others (read-only)",
    inputSchema: { type: "object", properties: { only: { type: "array" }, list_only: { type: "boolean" } }, required: [], additionalProperties: false },
    requiredScope: "preview",
    handler: async (args) => {
      const { only = [], list_only: listOnly } = args as { only?: unknown[]; list_only?: boolean };
      if (only.some((ref) => typeof ref !== "string")) throw new Error("only is a list of keys, IDs or names");
      const engine = await from.engine();
      if (!engine) throw new Error("the engine is not there: set LAYOUTHERO_ENGINE_WASM to lh_adapter.wasm");
      try {
        const input = inputOf({ document: from.document(), assets: from.assets(), engine, encoders: from.encoders }, only as string[], { maxPixels: ANSWER_PIXELS, withhold: true });
        if (listOnly) {
          const checked = await checkHandOver(input);
          const assets = input.items.map(({ key, kind, name, page_name: page, width, height, uses, found }) => ({
            key, kind, name, page, width, height, uses, ...(found ? { found } : {}),
          }));
          return { assets, files: checked.files.map(({ key, path }) => ({ key, path })), missing: checked.missing };
        }
        const packed: ZipEntry[] = [];
        const result = await handOver(input, { limits: ANSWER_LIMITS, write: (path, bytes) => void packed.push({ path, bytes }) });
        if (!result.ok) throw new Error(result.message);
        if (packed.length === 0) throw new Error(`no file could be made: ${result.missing.map(missingLine).join("; ")}`);
        packed.push({ path: MANIFEST_PATH, bytes: handOverManifest(result.files, result.missing) });
        const zip = writeZip(packed);
        const info = { files: result.files, missing: result.missing, bytes: zip.byteLength };
        return new McpImage("application/zip", Buffer.from(zip).toString("base64"), info, "assets.zip");
      } finally {
        engine.dispose();
      }
    },
  };
}
