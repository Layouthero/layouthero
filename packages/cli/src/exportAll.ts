// V5-F14: `layouthero export-all` and the MCP tool `export_all`: every file of the rows a design keeps, drawn with
// the same code as the editor. The command writes to a new ZIP or into a folder and never over a file that is there.
// The tool answers with a ZIP and writes nothing; private and confidential layers are left out unless the command says `--include-private`, and an agent gets them as grey
// boxes, never a hidden layer.
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { documentInUse, EXPORT_ZIP_LIMITS, HIDDEN_LAYER_REASON, planExportAll, withoutPrivateLayers, type Document, type ExportEntry } from "@layouthero/core";
import { checkExport, exportAll, withheldFromPictures, writeZip, type ExportAllInput, type MadeEntry, type ZipEntry } from "@layouthero/export";
import { pictureEncoder, type LoadEncoder } from "@layouthero/export/src/encoders";
import { McpImage, type McpTool } from "@layouthero/mcp";
import type { RustRenderer } from "@layouthero/renderer";
import { many } from "./args";
import { registerImages, type PictureFrom } from "./picture";
import { safeFolder, writeNew } from "./writeFiles";

const NOTHING = "no layer or export area of this design has export rows";

/** The entries of the layers and areas a person means, by ID or by name; all entries when none are named. */
function chosen(entries: ExportEntry[], only: readonly string[]): ExportEntry[] {
  if (only.length === 0) return entries;
  const ids = new Set<string>();
  for (const ref of only) {
    const byId = entries.filter((entry) => entry.id === ref);
    const found = byId.length > 0 ? byId : entries.filter((entry) => entry.name === ref);
    if (found.length === 0) throw new Error(`no layer or export area with export rows is named ${ref}`);
    for (const entry of found) ids.add(entry.id);
  }
  return entries.filter((entry) => ids.has(entry.id));
}

const inputOf = (from: PictureFrom, entries: ExportEntry[], agent?: { maxPixels: number }): ExportAllInput => ({
  document: from.document,
  entries,
  renderer: from.engine,
  imageProblem: registerImages(from.engine, from.assets),
  encode: pictureEncoder(from.encoders),
  originals: from.assets,
  // For an agent, private and confidential layers are grey boxes, as in `export_picture`.
  ...(agent ? { maxPixels: agent.maxPixels, withhold: true } : {}),
});

const missingLine = (entry: ExportEntry): string => `missing: ${entry.path} (${entry.name}): ${entry.missing}`;

/** What an SVG of the list does not hold as shapes. */
const lossLines = (files: readonly MadeEntry[]): string[] =>
  files.flatMap((entry) => (entry.losses ?? []).map((loss) => `${entry.path}: ${loss.name}: ${loss.what}, ${loss.shapes ? "kept as shapes" : loss.picture ? "as a picture inside" : "left out"}`));

/**
 * The design a person's command writes from: as for `picture`, without private and confidential layers unless
 * `--include-private`, and saying which were left out.
 */
export function ownDesign(document: Document, args: readonly string[], print: (line: string) => void): Document {
  if (args.includes("--include-private")) return document;
  const { document: without, left } = withoutPrivateLayers(document);
  if (left.length > 0) print(`left out, marked private or confidential: ${left.map((layer) => layer.name).join(", ")}. Add --include-private to write them.`);
  return without;
}

/** Returns false when a file of the list could not be made. */
export async function runExportAll(from: PictureFrom, args: string[], out: string, print: (line: string) => void): Promise<boolean> {
  const document = ownDesign(from.document, args, print);
  const entries = chosen(planExportAll(document), many(args, "--only"));
  if (entries.length === 0) throw new Error(NOTHING);
  const zip = out.toLowerCase().endsWith(".zip");
  // Refused before anything is drawn: an export never replaces a file.
  if (zip) {
    if (existsSync(out)) throw new Error(`${out} already exists; choose another name`);
  } else {
    if (existsSync(out) && !statSync(out).isDirectory()) throw new Error(`${out} is not a folder; give a folder or a name that ends in .zip`);
    const there = entries.find((entry) => existsSync(join(out, entry.path)));
    if (there) throw new Error(`${join(out, there.path)} already exists; choose another folder`);
  }

  const packed: ZipEntry[] = [];
  const result = await exportAll(inputOf({ ...from, document }, entries), {
    ...(zip ? { limits: EXPORT_ZIP_LIMITS.desktop } : {}),
    write: (entry, bytes) => {
      if (zip) {
        packed.push({ path: entry.path, bytes });
        return;
      }
      mkdirSync(out, { recursive: true });
      writeNew(safeFolder(out, entry.path), bytes);
      print(join(out, entry.path));
    },
  });
  if (!result.ok) throw new Error(result.message);
  for (const entry of result.missing) print(missingLine(entry));
  for (const line of lossLines(result.files)) print(line);
  if (result.files.length === 0) throw new Error("no file could be made");
  if (zip) {
    mkdirSync(dirname(out), { recursive: true });
    writeNew(out, writeZip(packed));
    print(`${out}: ${result.files.length} files`);
  }
  return result.missing.length === 0;
}

/** An answer to an agent stays small enough to be read. */
const ANSWER_PIXELS = 4096 * 4096;
const ANSWER_LIMITS = { files: EXPORT_ZIP_LIMITS.desktop.files, bytes: 4 * 1024 * 1024 };

const listed = (entry: MadeEntry) => ({
  path: entry.path,
  [entry.kind]: entry.id,
  page: entry.page_name,
  ...(entry.missing ? { reason: entry.missing } : {}),
  ...(entry.losses ? { losses: entry.losses } : {}),
  ...(entry.fontsNotInside ? { warning: "text is written as text, without its fonts" } : {}),
});

/** `export_all` of `mcp serve`: a ZIP of every row comes back in the answer; no file is written. */
export function exportAllTool(from: { document: () => Document; assets: () => Record<string, Uint8Array>; engine: () => Promise<RustRenderer | null>; encoders: LoadEncoder }): McpTool {
  return {
    name: "export_all",
    version: "1.0.0",
    description:
      "Every file of the export rows kept on layers and export areas, as one ZIP. list_only true answers with the file names and draws nothing but what it needs to say which will be missing. " +
      "only: IDs or names of layers and areas to take. Hidden layers are left out; private and confidential ones have no file and are grey boxes inside others (read-only)",
    inputSchema: { type: "object", properties: { only: { type: "array" }, list_only: { type: "boolean" } }, required: [], additionalProperties: false },
    requiredScope: "preview",
    handler: async (args) => {
      const { only = [], list_only: listOnly } = args as { only?: unknown[]; list_only?: boolean };
      if (only.some((ref) => typeof ref !== "string")) throw new Error("only is a list of IDs or names");
      const document = documentInUse(from.document());
      // Their rows are not listed and their names said nowhere.
      const withheld = withheldFromPictures(document, { includeHidden: true });
      const entries = chosen(planExportAll(document, { without: withheld }).filter((entry) => entry.missing !== HIDDEN_LAYER_REASON), only as string[]);
      if (entries.length === 0) throw new Error(NOTHING);
      const engine = await from.engine();
      if (!engine) throw new Error("the engine is not there: set LAYOUTHERO_ENGINE_WASM to lh_adapter.wasm");
      try {
        const input = inputOf({ document, assets: from.assets(), engine, encoders: from.encoders }, entries, { maxPixels: ANSWER_PIXELS });
        if (listOnly) {
          const checked = await checkExport(input);
          return { files: checked.filter((entry) => !entry.missing).map(listed), missing: checked.filter((entry) => entry.missing).map(listed) };
        }
        const packed: ZipEntry[] = [];
        const result = await exportAll(input, { limits: ANSWER_LIMITS, write: (entry, bytes) => void packed.push({ path: entry.path, bytes }) });
        if (!result.ok) throw new Error(result.message);
        if (packed.length === 0) throw new Error(`no file could be made: ${result.missing.map(missingLine).join("; ")}`);
        const zip = writeZip(packed);
        const info = { files: result.files.map(listed), missing: result.missing.map(listed), bytes: zip.byteLength };
        return new McpImage("application/zip", Buffer.from(zip).toString("base64"), info, "export.zip");
      } finally {
        engine.dispose();
      }
    },
  };
}
