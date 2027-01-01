// @layouthero/cli — M4-05 Local developer CLI.
// Commands: init, inspect, audit, export, mcp serve.
// Documented exit codes: 0 = success, 1 = fatal error, 2 = quality/export findings.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { gifInfo, privateLetterLabels, BUNDLED_FACES, DocumentStore, boundValuesRows, createOwnerActor, describeSlot, fileNamePart, inspectSelectionValues, instanceSlotReport, lookSectionsForLayer, packArchive, parseDocumentJson, parseId, selectionValues, withheldLayerIds, withoutPrivateLayers, type Document, type LeftOutLayer } from "@layouthero/core";
// The one version of the release, for the app and the command line: the build writes it in.
import rootPackage from "../../../package.json";
import type { ApprovalChannel } from "./approvals";
import { writeInside } from "./args";
import { safeText } from "./changePreview";
import { readDesign, readValidDesign } from "./designFile";
import { DocumentFile } from "./documentFile";
import { cmdIcons, ICON_USAGE, loadIconSets } from "./icons";
import { cmdShapes, SHAPE_USAGE } from "./shapes";
import { cmdFlatten, cmdOutline, OUTLINE_USAGE } from "./outline";
import { cmdSiteFiles, SITE_FILES_USAGE } from "./siteFiles";

const EXIT_SUCCESS = 0;
const EXIT_FATAL = 1;
const EXIT_FINDINGS = 2;

function printUsage(): void {
  console.log(
    "Usage: layouthero <command> [args]\n\n" +
    "Commands:\n" +
    "  --version               Show which version this is\n" +
    "  init <dir>              Write a blank project as <dir>/<name>.lhproj; never replaces a file\n" +
    "  inspect <file>          Show document metadata of a .lhproj or .json\n" +
    "          [--values <layer-id,…>]  and the colors, fonts, sizes and spacing those layers use\n" +
    "  values [--all] <file> <page> <layer>...  List the values seen in a selection of layers (bounded unless --all)\n" +
    "  audit <file> [--engine <wasm>]  Run the Review rules on a .json or .lhproj\n" +
    "  export <file> --target html|react|tailwind [--out <dir>] [--engine <wasm>] [--include-private]\n" +
    "                          Export to HTML/CSS, React TSX or Tailwind CSS, with the images of a .lhproj and the fonts\n" +
    "  tokens <file> --out <dir>\n" +
    "                          Write the variables as tokens.css, tokens.ts and tokens.json, with every mode\n" +
    "  bundle <file> --out <dir> [--requirements <json>] [--screenshot <frame>=<png>] [--include-private]\n" +
    "                          Build verified delivery bundle (tokens/manifest/screenshots/issues/source)\n" +
    "                          Private and confidential layers are left out of export, bundle and code propose\n" +
    "                          unless --include-private is given.\n" +
    "  code check <file> --repo <dir> --mapping <json> [--base <branch>] [--page <page>] [--app <address>] [--pin]\n" +
    "                          Compare the components of a design with those of a local Git repository\n" +
    "  code propose <file> --repo <dir> --mapping <json> --into <path.tsx> --branch <new> --out <change.json>\n" +
    "               [--include <folder>=<path in the repository>]... [--component <name>] [--message <text>] [--include-private]\n" +
    "                          Write a page that uses the repository's own components as a change file;\n" +
    "                          --include adds the text files of a folder, for example an export\n" +
    "  code apply <change.json> --repo <dir> [--only <path>]...\n" +
    "                          Show the exact diff, ask, then write it as a new local branch\n" +
    "  code import <page.html> --out <new folder> [--root <folder>] [--width <px>]\n" +
    "                          Turn a local page into a project with editable layers; no script runs\n" +
    "  code compare <design> (--dir <folder> | --url <address> --allow <origin>) --out <new folder>\n" +
    "               [--widths 390,768,1440] [--revision <n>] [--map <source-map.json>]\n" +
    "                          Compare a design with its implementation: element, component, width, difference\n" +
    "  fonts missing <design>  List fonts that are neither bundled nor in the project, with their uses\n" +
    "  fonts replace <design> --replace <name>=<typeface> [--replace ...] [--engine <wasm>] [--yes]\n" +
    "                          Say what changes and which letters are lacking, ask, then write the file\n" +
    "  check <design> --baseline <dir> --out <new folder> [--previous <dir>]\n" +
    "                          Draw every screen and list what differs from the approved pictures (for CI)\n" +
    "  check approve <design> --baseline <dir>\n" +
    "                          Show the differences, ask, then make the current pictures the approved ones\n" +
    "  check-site <file> [--page <name>] [--screen <name>] [--engine <lh_adapter.wasm>] [--json]\n" +
    "                          Check the pages or screens the export writes, in words; never blocks (exit 0)\n" +
    ICON_USAGE +
    SITE_FILES_USAGE +
    "  picture <design> (--layer <name|id>... | --area <name|id>) --out <file.png|jpg|webp|avif|svg|pdf>\n" +
    "               [--page <name|id>] [--scale <n> | --width <px> | --height <px>] [--quality <1-100>] [--lossless]\n" +
    "               [--background <#rrggbb|transparent>] [--resampling smooth|sharp|pixels] [--no-outside] [--no-frame-fill] [--trim]\n" +
    "               [--no-pictures-inside] [--picture-scale <1-4>]   (SVG and PDF)\n" +
    "               [--layer-ids] [--text-as-text]   (SVG only)\n" +
    "               [--include-private]\n" +
    "                          Write one picture of layers or of an export area. Private and confidential layers\n" +
    "                          are left out unless --include-private is given.\n" +
    "  export-all <design> --out <folder|file.zip> [--only <name|id>]... [--include-private] [--engine <wasm>]\n" +
    "                          Write every file of the export rows kept on layers and export areas\n" +
    "  export-assets <design> --out <folder|file.zip> [--only <name|id>]... [--include-private] [--engine <wasm>]\n" +
    "                          Write those files, the icons and the pictures, with manifest.json\n" +
    SHAPE_USAGE +
    OUTLINE_USAGE +
    "  mcp serve --file <file> Start MCP server (stdio JSON-RPC 2.0) on a .lhproj or .json\n" +
    "                          Private, confidential and hidden layers are withheld from the agent;\n" +
    "                          --include-hidden lets it see the hidden ones\n" +
    "  mcp serve --file <file> --http [--port <n>] [--minutes <n>]\n" +
    "                          The same over HTTP for a program on this computer; shows an access token once\n" +
    "  mcp remote list|revoke [<id>] --file <file>  End an access given with --http\n" +
    "  mcp approvals list|show|approve|reject|revoke [<proposal>] --file <file>\n" +
    "                          Decide what an agent connected to mcp serve may apply\n" +
    "  mcp connect --command <exe> [--arg <a>]...  Start a stdio MCP server, list its tools\n\n" +
    "Exit codes:\n" +
    "  0  success\n" +
    "  1  fatal error (file not found, parse error)\n" +
    "  2  quality/export findings (partial or blocked)\n"
  );
}

/** Where lh_adapter.wasm is: `--engine`, then LAYOUTHERO_ENGINE_WASM, then the build of this checkout. */
function enginePath(explicit: string | undefined): string {
  return explicit ?? process.env.LAYOUTHERO_ENGINE_WASM ?? join(dirname(fileURLToPath(import.meta.url)), "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
}

/**
 * The engine. `--engine` or LAYOUTHERO_ENGINE_WASM names lh_adapter.wasm (an unreadable one is an error);
 * without either the built artifact of this checkout is used, and null means there is none.
 */
export async function engineBytes(explicit: string | undefined): Promise<Uint8Array | null> {
  const named = explicit ?? process.env.LAYOUTHERO_ENGINE_WASM;
  const file = enginePath(explicit);
  try {
    return new Uint8Array(await readFile(file));
  } catch (err) {
    if (named) throw err;
    return null;
  }
}

async function openEngine(explicit: string | undefined) {
  const bytes = await engineBytes(explicit);
  if (!bytes) return null;
  const { openRustRenderer } = await import("@layouthero/renderer");
  return openRustRenderer(bytes);
}

/** The font files of the engine by the id of their face; null without an engine, or with one that cannot give them. */
const engineFonts = (explicit: string | undefined) => async (ids: readonly string[]): Promise<Map<string, Uint8Array> | null> => {
  const bytes = await engineBytes(explicit);
  if (!bytes) return null;
  const { instantiateRustWasmHost } = await import("@layouthero/renderer");
  const host = await instantiateRustWasmHost(bytes);
  try {
    const files = new Map<string, Uint8Array>();
    for (const id of ids) {
      const file = host.fontBytes?.(BUNDLED_FACES.findIndex((face) => face.id === id));
      if (file) files.set(id, file);
    }
    return files;
  } catch {
    // An engine older than its font files. The report then says that the page only names its fonts.
    return null;
  } finally {
    host.dispose();
  }
};

/** The engine's layout of the document, as the Review view computes it. Without an engine the layout rules say so on stderr. */
async function engineLayout(document: any, explicit: string | undefined, without = "layout rules use authored geometry") {
  const renderer = await openEngine(explicit);
  if (!renderer) {
    console.error(`Warning: engine not found; ${without}. Set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine to audit.`);
    return undefined;
  }
  try {
    const { projectLayoutBoxes } = await import("@layouthero/quality");
    return projectLayoutBoxes(renderer, document);
  } finally {
    renderer.dispose();
  }
}

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

/** The line on stderr when an export leaves layers out: names, at most five, then how many more. */
function leftOutNotice(left: LeftOutLayer[]): string {
  const shown = left.slice(0, 5).map(
    (entry) => `"${safeText(entry.name)}" (${entry.where === "page" ? `page "${safeText(entry.holderName)}"` : `component "${safeText(entry.holderName)}"`})`,
  );
  const more = left.length > 5 ? `, and ${left.length - 5} more` : "";
  return `Left out ${left.length} ${left.length === 1 ? "layer" : "layers"} marked private or confidential: ${shown.join(", ")}${more}. Add --include-private to write them.`;
}

/**
 * The document an export writes: private and confidential layers left out, unless `--include-private`.
 * `left` holds the outermost layers left out (empty when the flag is given); the notice goes to stderr.
 */
function forExport(document: Document, args: string[]): { document: Document; left: LeftOutLayer[] } {
  if (args.includes("--include-private")) return { document, left: [] };
  const reduced = withoutPrivateLayers(document);
  if (reduced.left.length > 0) console.error(leftOutNotice(reduced.left));
  return reduced;
}

async function cmdInit(args: string[]): Promise<number> {
  const dir = args[0];
  if (!dir || dir.startsWith("--")) {
    console.error("Error: init requires <dir>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const file = await (await import("./init")).initProject(dir);
    console.log(`Created ${file}`);
    console.log("Open it in LayoutHero with \"Import .lhproj\", or give it to an agent: layouthero mcp serve --file <file>");
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

/** The slots of the components, and what each instance holds in them; nothing for a file without slots. */
function slotSummary(doc: Document): { slots?: unknown[]; slotContent?: unknown[] } {
  const slots = (doc.components ?? []).flatMap((component) =>
    (component.slots ?? []).map((slot) => ({ component: component.id.value, ...describeSlot(slot) })),
  );
  if (slots.length === 0) return {};
  const nodes = doc.manifest.pages.flatMap((page) => page.nodes);
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const slotContent = nodes.flatMap((node) => {
    const found = node.kind === "instance" && node.children.length > 0 ? instanceSlotReport(doc, node, byId) : null;
    return found ? [{ instance: node.id.value, slots: found }] : [];
  });
  return { slots, ...(slotContent.length > 0 ? { slotContent } : {}) };
}

/** The instances on pages that size a side themselves: width, height. */
function ownSizeSummary(doc: Document): { ownSizes?: unknown[] } {
  const ownSizes = (doc.manifest?.pages ?? []).flatMap((page) =>
    page.nodes.flatMap((node) => (node.own_size ? [{ instance: node.id.value, ownSize: node.own_size }] : [])),
  );
  return ownSizes.length > 0 ? { ownSizes: ownSizes.slice(0, 200) } : {};
}

async function cmdValues(args: string[]): Promise<number> {
  const all = args.includes("--all");
  const [file, pageId, ...ids] = args.filter((arg) => arg !== "--all");
  if (!file || !pageId || ids.length === 0) {
    console.error("Error: values requires <file> <page> <layer>...");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const parsed = parseDocumentJson(JSON.stringify((await readDesign(file)).document));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const doc = parsed.value;
    // Private, confidential and hidden layers are left out, as in the other readings.
    const withheld = new Set(withheldLayerIds(doc, { includeHidden: true }));
    const pages = doc.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.filter((node) => !withheld.has(node.id.value)) }));
    if (!pages.some((page) => page.id.value === pageId)) {
      console.error(`Error: page ${pageId} not found`);
      return EXIT_FATAL;
    }
    const { rows } = selectionValues({ ...doc, manifest: { ...doc.manifest, pages } }, parseId(pageId), ids.map((id) => parseId(id)));
    const bounded = all ? null : boundValuesRows(rows);
    printJson({
      revision: doc.manifest.revision,
      page_id: pageId,
      rows: bounded ? bounded.rows : rows,
      ...(bounded && bounded.omittedRows > 0 ? { omitted_rows: bounded.omittedRows } : {}),
      ...(withheld.size > 0 ? { withheld: `${withheld.size} ${withheld.size === 1 ? "layer" : "layers"} withheld` } : {}),
    });
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdInspect(args: string[]): Promise<number> {
  const file = args[0];
  if (!file) {
    console.error("Error: inspect requires <file>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const design = await readDesign(file);
    const doc = design.document as any;
    const animated = (doc.animated_pictures ?? []).flatMap((hash: string) => {
      const bytes = design.archive?.assets?.[hash];
      if (!bytes) return [{ asset_ref: hash, animated: true }];
      const info = gifInfo(bytes);
      return info ? [{ asset_ref: hash, animated: true, frames: info.frames, duration_ms: info.duration_ms, loop_count: info.loop_count }] : [{ asset_ref: hash, animated: true }];
    });
    // Private-use letters are said in words ("U+E123"), never as invisible characters.
    const symbols = (doc.manifest?.pages ?? [])
      .flatMap((page: any) =>
        (page.nodes ?? []).flatMap((node: any) => {
          const codes = node.text && "characters" in node.text ? privateLetterLabels(node.text.characters) : [];
          return codes.length > 0 ? [{ page: page.name, id: node.id?.value ?? node.id, name: node.name, codePoints: codes }] : [];
        }),
      )
      .slice(0, 200);
    const chosen = flag(args, "--values")?.split(",").filter(Boolean) ?? [];
    let inspectedValues;
    if (chosen.length > 0) {
      const parsed = parseDocumentJson(JSON.stringify(doc));
      if (!parsed.ok) throw new Error(parsed.error.message);
      const withheld = new Set(withheldLayerIds(parsed.value));
      inspectedValues = inspectSelectionValues(parsed.value, chosen, (id) => withheld.has(id));
    }
    // The chosen languages (`export.reading.1`); a file without them prints as before.
    const pageLanguages = (doc.manifest?.pages ?? []).flatMap((page: any) => (page.language ? [[page.id.value ?? page.id, page.language]] : []));
    // Search and sharing fields (`site.search.1`); a file without them prints as before.
    const pageWeb = (doc.manifest?.pages ?? []).flatMap((page: any) =>
      page.web
        ? [{
            id: page.id?.value ?? page.id,
            name: page.name,
            ...(page.web.path !== undefined ? { path: page.web.path } : {}),
            ...(page.web.title !== undefined ? { title: page.web.title } : {}),
            ...(page.web.description !== undefined ? { description: page.web.description } : {}),
            ...(page.web.image ? { image: "asset_ref" in page.web.image ? { asset_ref: page.web.image.asset_ref } : { node_id: page.web.image.node_id?.value ?? page.web.image.node_id } } : {}),
            ...(page.web.hidden === true ? { hidden: true } : {}),
          }]
        : [],
    );
    printJson({
      documentId: doc.manifest?.document_id,
      revision: doc.manifest?.revision,
      title: doc.manifest?.title,
      ...(doc.manifest?.language ? { language: doc.manifest.language } : {}),
      ...(pageLanguages.length > 0 ? { pageLanguages: Object.fromEntries(pageLanguages) } : {}),
      ...(() => { const site = doc.manifest?.site; if (!site) return {}; const { files: _files, ...rest } = site; return Object.keys(rest).length > 0 ? { site: rest } : {}; })(),
      ...(doc.manifest?.site?.files?.length ? { siteFiles: doc.manifest.site.files.map((f: { path: string; text: string }) => ({ path: f.path, size: Buffer.byteLength(f.text, "utf8") })) } : {}),
      ...(pageWeb.length > 0 ? { pageWeb } : {}),
      pageCount: doc.manifest?.pages?.length ?? 0,
      tokenCount: doc.tokens?.length ?? 0,
      componentCount: doc.components?.length ?? 0,
      ...(doc.component_sets?.length ? { componentSetCount: doc.component_sets.length } : {}),
      ...(animated.length > 0 ? { animatedPictures: animated } : {}),
      ...(symbols.length > 0 ? { symbols } : {}),
      // Per layer, what an instance may change: the sections that are allowed and not locked.
      components: (doc.components ?? []).slice(0, 200).map((component: Document["components"][number]) => ({
        id: component.id.value,
        name: component.name,
        layers: component.nodes.slice(0, 200).map((layer) => ({
          id: layer.id.value,
          name: layer.name,
          kind: layer.kind,
          ...(layer.own_size ? { ownSize: layer.own_size } : {}),
          mayChange: lookSectionsForLayer(component, layer.id.value)
            .filter((section) => section.editable)
            .map((section) => section.id),
        })),
      })),
      ...(() => {
        const states = (doc.component_sets ?? []).flatMap((set: { name: string; axes: Array<{ name: string; states?: Record<string, string> }> }) =>
          set.axes.flatMap((axis) => (axis.states ? [{ set: set.name, axis: axis.name, states: axis.states }] : [])),
        );
        return states.length > 0 ? { componentSetStates: states } : {};
      })(),
      ...(() => {
        const followed = (doc.component_sets ?? []).flatMap((set: { name: string; width_axis?: string }) =>
          set.width_axis === undefined ? [] : [{ set: set.name, axis: set.width_axis }],
        );
        return followed.length > 0 ? { componentSetWidth: followed } : {};
      })(),
      ...slotSummary(doc),
      ...ownSizeSummary(doc),
      ...(inspectedValues ? { selectionValues: inspectedValues } : {}),
    });
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdAudit(args: string[]): Promise<number> {
  const file = args[0];
  if (!file) {
    console.error("Error: audit requires <file>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { document: doc, assetHashes } = await readValidDesign(file);
    const { generateHandoffReport, serializeHandoffDeterministic } = await import("@layouthero/handoff");
    const layoutProjections = await engineLayout(doc, flag(args, "--engine"));
    const report = generateHandoffReport(doc, {
      qualityOptions: { assetHashes, layoutProjections },
      includeQuality: true,
      includeExport: false,
      includeUnresolved: true,
      failOnErrors: true,
    });
    // Same document -> same bytes: no generatedAt in the printed report.
    console.log(serializeHandoffDeterministic(report));
    return report.status === "blocked" || report.status === "partial"
      ? EXIT_FINDINGS
      : EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdExport(args: string[]): Promise<number> {
  const file = args[0];
  const targetIndex = args.indexOf("--target");
  const target = targetIndex >= 0 ? args[targetIndex + 1] : "html";
  if (!file) {
    console.error("Error: export requires <file>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { document, assets } = await readValidDesign(file);
    const exported = forExport(document, args);
    const { exportHtml, exportReact, exportTailwind } = await import("@layouthero/export");
    if (!["html", "react", "tailwind"].includes(target ?? "")) throw new Error(`unknown export target "${target}"; use html, react or tailwind`);
    const page = await (await import("./pageFiles")).pageFiles(exported.document, assets, engineFonts(flag(args, "--engine")), async () => openEngine(flag(args, "--engine")), document);
    const doc = page.document;
    // The same options as the Deliver view's bundle.
    const base = { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, ...page.options };
    const result =
      target === "react"
        ? exportReact(doc, { ...base, format: "react" })
        : target === "tailwind"
        ? exportTailwind(doc, base)
        : exportHtml(doc, { ...base, format: "html" });
    const files = page.with(result.files, result.siteFiles);
    const out = flag(args, "--out");
    if (out) writeInside(out, files);
    printJson({
      format: result.format,
      revision: result.revision,
      documentId: result.documentId,
      supported: result.supported,
      diagnostics: page.findings(result.diagnostics),
      fileCount: files.length,
      leftOut: exported.left.length,
    });
    return result.supported ? EXIT_SUCCESS : EXIT_FINDINGS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

function collectDescendants(doc: any, page: any, frameId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
    const node = page.nodes.find((n: any) => n.id.value === id);
    if (!node) return;
    for (const child of node.children ?? []) walk(child.value);
  };
  walk(frameId);
  const node = page.nodes.find((n: any) => n.id.value === frameId);
  if (!node) out.length = 0;
  void doc;
  return out;
}

async function cmdTokens(args: string[]): Promise<number> {
  const file = args[0];
  const out = flag(args, "--out");
  if (!file || !out) {
    console.error("Error: tokens requires <file> --out <dir>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { document } = await readValidDesign(file);
    const { exportTokenFiles } = await import("@layouthero/export");
    const { files, diagnostics } = exportTokenFiles(document);
    writeInside(out, files);
    printJson({ revision: document.manifest.revision, documentId: document.manifest.document_id, fileCount: files.length, diagnostics });
    return diagnostics.length > 0 ? EXIT_FINDINGS : EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdBundle(args: string[]): Promise<number> {
  const file = args[0];
  const outIndex = args.indexOf("--out");
  const finalDir = outIndex >= 0 ? args[outIndex + 1] : undefined;
  const reqIndex = args.indexOf("--requirements");
  const reqFile = reqIndex >= 0 ? args[reqIndex + 1] : undefined;
  const screenshotArgs: Array<{ frameId: string; path: string }> = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--screenshot" && args[i + 1]) {
      const value = args[i + 1]!;
      const eq = value.indexOf("=");
      if (eq > 0) screenshotArgs.push({ frameId: value.slice(0, eq), path: value.slice(eq + 1) });
    }
  }
  if (!file || !finalDir) {
    console.error("Error: bundle requires <file> --out <dir>");
    printUsage();
    return EXIT_FATAL;
  }
  // D47: build everything in a sibling staging dir, then swap it in. A failure at
  // any point leaves the previous bundle (and its manifest.json) untouched.
  const target = resolve(finalDir);
  const outDir = `${target}.lh-tmp-${process.pid}-${Date.now()}`;
  try {
    await assertReplaceable(target);
    const { document, archive: source } = await readDesign(file);
    const exported = forExport(document as Document, args);
    const doc = exported.document as any;
    const { auditDocument } = await import("@layouthero/quality");
    const { assetsLeftOut, exportHtml, exportReact } = await import("@layouthero/export");
    // The inputs of `audit` on the same file, so both report the same quality findings.
    const quality = auditDocument(doc, { layoutProjections: await engineLayout(doc, undefined), ...(source ? { assetHashes: Object.keys(source.assets) } : {}) });
    const page = await (await import("./pageFiles")).pageFiles(doc, source?.assets, engineFonts(undefined), async () => openEngine(undefined), document as Document);
    const html = exportHtml(page.document, { format: "html", width: 1440, ...page.options });
    const react = exportReact(page.document, { format: "react", width: 1440, ...page.options });
    const pages = page.with([...html.files, ...react.files]);

    const requirements: Array<{ id: string; requirement?: string; frameId?: string }> = reqFile
      ? JSON.parse(await readFile(reqFile, "utf-8"))
      : doc.manifest.pages.flatMap((page: any) =>
          page.ordered_root_ids.map((root: any) => ({
            id: `screen:${page.id.value}:${root.value}`,
            frameId: root.value,
            requirement: `Render ${page.name} / ${root.value}`,
          })),
        );
    const bundleIssues: Array<{ ruleId: string; severity: string; message: string; source: string }> = quality.issues.map(
      (issue: any) => ({
        ruleId: issue.ruleId,
        severity: issue.severity,
        message: issue.message,
        source: "quality",
      }),
    );
    for (const diag of page.findings([...html.diagnostics, ...react.diagnostics])) {
      bundleIssues.push({
        ruleId: diag.ruleId,
        severity: diag.severity,
        message: diag.message,
        source: "export",
      });
    }

    const mappings: Array<Record<string, unknown>> = [];
    const screenshotByFrame = new Map(screenshotArgs.map((item) => [item.frameId, item.path]));
    const screenshots: Array<Record<string, unknown>> = [];
    for (const requirement of requirements) {
      const frameId = requirement.frameId ?? "";
      const page = doc.manifest.pages.find((p: any) => p.nodes.some((n: any) => n.id.value === frameId));
      const sourceNodeIds = page ? collectDescendants(doc, page, frameId) : [];
      const mapped = Boolean(page && sourceNodeIds.length > 0);
      if (!mapped) {
        bundleIssues.push({
          ruleId: "REQUIREMENT_UNMAPPED",
          severity: "error",
          message: `Requirement ${requirement.id} frame ${frameId || "<none>"} not found in document.`,
          source: "bundle",
        });
      }
      const screenshotPath = screenshotByFrame.get(frameId);
      if (!screenshotPath) {
        bundleIssues.push({
          ruleId: "SCREENSHOT_MISSING",
          severity: "warning",
          message: `No screenshot supplied for screen ${frameId || requirement.id}; package is partial (not silently complete).`,
          source: "bundle",
        });
      }
      mappings.push({
        requirementId: requirement.id,
        requirement: requirement.requirement ?? null,
        pageId: page?.id.value ?? null,
        screenId: page ? `${page.id.value}:${frameId}` : null,
        frameId: frameId || null,
        sourceNodeIds,
        status: mapped ? "mapped" : "unmapped",
      });
    }

    filesEnsure: {
      await mkdir(outDir, { recursive: true });
      await mkdir(join(outDir, "source"), { recursive: true });
      await mkdir(join(outDir, "screenshots"), { recursive: true });
    }
    writeInside(join(outDir, "source"), pages);
    for (const requirement of mappings) {
      const frameId = String(requirement.frameId ?? "not-applicable");
      const shotPath = screenshotByFrame.get(String(requirement.frameId ?? ""));
      if (!shotPath || requirement.status !== "mapped") continue;
      const bytes = await readFile(shotPath);
      const dest = `screenshots/${fileNamePart(frameId)}.png`;
      writeInside(outDir, [{ path: dest, content: bytes }]);
      screenshots.push({
        frameId,
        path: dest,
        bytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }

    // Collections stand beside the tokens that name them; without any, the file is as before.
    const collections = doc.token_collections?.length ? { token_collections: doc.token_collections } : {};
    const tokensJson = JSON.stringify({ schema: "layouthero-tokens-v1", revision: doc.manifest.revision, tokens: doc.tokens, ...collections }, null, 2) + "\n";
    // The archive holds the reduced document, and an asset that only left-out layers use is not packed with it.
    const hidden = assetsLeftOut(document as Document, doc);
    const packed = <T>(assets: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(assets).filter(([hash]) => !hidden.has(hash)));
    const archive = await packArchive({
      document: doc,
      assets: packed(source?.assets ?? {}),
      manifest: source ? { ...source.manifest, assets: packed(source.manifest.assets ?? {}) } : { assets: {} },
      brief: source?.brief,
    });
    if (!archive.ok || !archive.bytes) throw new Error(`source archive failed: ${archive.errors.join("; ")}`);
    const archiveBytes = Buffer.from(archive.bytes);
    await writeFile(join(outDir, "tokens.json"), tokensJson, "utf-8");
    await writeFile(join(outDir, "archive.lhproj"), archiveBytes);

    const hasError = bundleIssues.some((i) => i.severity === "error");
    const hasWarning = bundleIssues.some((i) => i.severity === "warning");
    const status = hasError ? "blocked" : hasWarning ? "partial" : "complete";
    const issuesJson = JSON.stringify({ schema: "layouthero-issues-v1", status, issues: bundleIssues }, null, 2) + "\n";
    await writeFile(join(outDir, "issues.json"), issuesJson, "utf-8");

    const fileEntries = [
      "tokens.json",
      "issues.json",
      "archive.lhproj",
      ...pages.map((file) => `source/${file.path}`),
      ...screenshots.map((s: any) => String(s.path)),
    ];
    const manifestFiles: Array<Record<string, unknown>> = [];
    for (const rel of fileEntries) {
      const bytes = await readFile(join(outDir, rel));
      manifestFiles.push({ path: rel, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
    const manifest = {
      schema: "layouthero-delivery-bundle-v1",
      documentId: doc.manifest.document_id,
      revision: doc.manifest.revision,
      title: doc.manifest.title,
      status,
      tokens: { path: "tokens.json", count: doc.tokens.length },
      issues: { path: "issues.json", count: bundleIssues.length },
      screenshots,
      sourceArchive: { path: "archive.lhproj", bytes: archiveBytes.byteLength, sha256: createHash("sha256").update(archiveBytes).digest("hex") },
      requirementMapping: mappings,
      files: manifestFiles,
      manualReview: {
        keyboard: { status: "pending", required: true, note: "Keyboard path review is a human gate; see evidence README/checklist." },
      },
    };
    await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
    // The only timestamp lives here, outside manifest.json and outside its file list.
    await writeFile(join(outDir, "metadata.json"), JSON.stringify({ schema: "layouthero-delivery-metadata-v1", generatedAt: new Date().toISOString() }, null, 2) + "\n", "utf-8");
    await publishDirAtomic(outDir, target);
    printJson({ status, outDir: finalDir, mappingCount: mappings.length, screenshotCount: screenshots.length, issueCount: bundleIssues.length });
    return status === "complete" ? EXIT_SUCCESS : EXIT_FINDINGS;
  } catch (err: any) {
    await rm(outDir, { recursive: true, force: true });
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

/** An existing target is replaced wholesale, so it must be empty or a previous bundle. */
async function assertReplaceable(target: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(target);
  } catch (err: any) {
    if (err?.code === "ENOENT") return;
    throw err;
  }
  if (entries.length > 0 && !entries.includes("manifest.json")) {
    throw new Error(`refusing to replace "${target}": not empty and not a previous bundle (no manifest.json)`);
  }
}

/** Swap a fully written staging dir into place; restore the old dir if the swap fails. */
async function publishDirAtomic(staging: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  let backup: string | null = null;
  try {
    await stat(target);
    backup = `${staging}.old`;
    await rename(target, backup);
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw err;
  }
  try {
    await rename(staging, target);
  } catch (err) {
    if (backup) await rename(backup, target);
    throw err;
  }
  if (backup) await rm(backup, { recursive: true, force: true });
}

/** Tools that propose or save: they answer only while the file is still the one the server read. */
const ASSERTS_FILE = new Set(["propose", "change_color", "rename_layers", "set_site_file", "delete_site_file", "apply"]);

/** How long a regular expression of a client may run before it is stopped. */
const PATTERN_TIME_MS = 2_000;
const runBounded = <T>(step: () => T): T => {
  try {
    // The timeout stops whatever runs while this call is on the stack, a regular expression too.
    return runInNewContext("step()", { step }, { timeout: PATTERN_TIME_MS }) as T;
  } catch (err) {
    if ((err as { code?: string }).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw err;
    throw new Error(`PATTERN_TOO_SLOW: the regular expression ran for more than ${PATTERN_TIME_MS / 1000} seconds and was stopped; nothing was changed`);
  }
};

/**
 * Build the MCP server for `mcp serve`. External clients run as role `mcp_tool`
 * (no undo/redo, no owner rights). Apply needs a one-use approval issued by the
 * host through `approvals`; stdio clients cannot mint one. With a `channel` a person
 * issues them with `mcp approvals`; without one the server is propose-only.
 * Applied changes are saved to `path` first, and only if the file is still the one the server read
 * (see documentFile.ts); `reload` reads it again. `remote` changes the name of the client and nothing else.
 * Private, confidential and hidden layers are withheld from the client; `includeHidden` lets it see the hidden ones.
 */
async function buildMcpServeServer(path: string, channel?: ApprovalChannel, remote = false, includeHidden = false) {
  const { ProposalEngine } = await import("@layouthero/proposal");
  const { createMcpServer, buildDefaultTools, buildDocumentWideTools, buildInspectTool, buildValuesTool, buildIconTool, buildShapeTool, buildOutlineTool, buildFontTools, buildSiteFileTools, withholding, mayTell } = await import("@layouthero/mcp");
  const { letterSource } = await import("./fonts");
  // The outline tool needs the engine; without one it is simply not offered.
  let outlineEngine: Awaited<ReturnType<typeof instantiateRustWasmHost>> | null = null;
  const { instantiateRustWasmHost } = await import("@layouthero/renderer");
  const engineBytesForMcp = await engineBytes(undefined);
  if (engineBytesForMcp) {
    try {
      outlineEngine = await instantiateRustWasmHost(engineBytesForMcp);
    } catch {
      outlineEngine = null;
    }
  }
  const { createPermissionManager } = await import("@layouthero/permissions");
  const { generateHandoffReport } = await import("@layouthero/handoff");
  const { connectApprovals } = await import("./approvals");
  const file = new DocumentFile(path);
  const actorId = remote ? "mcp-remote-client" : "mcp-client";
  const approvals = createPermissionManager({ actor_id: actorId, actor_kind: "owner" });
  const server = createMcpServer({ transport: remote ? "http" : "stdio", version: rootPackage.version, actorId, actorKind: "mcp_tool" });

  /** Runs `step`; the client gets its refusal as an error, the person who runs the server a line on stderr. */
  const guarded = <T>(step: () => T): T => {
    try {
      return step();
    } catch (err) {
      if (/^DOCUMENT_CHANGED/.test((err as Error).message)) {
        console.error(`Warning: ${path} was changed outside this server. The agent's change was not saved; the agent has to reload the document and propose again.`);
      }
      throw err;
    }
  };

  /** The pages as the agent sees them: a tool that looks a layer up answers for a withheld one as for a missing one. */
  const seen = (document: Document): Document => {
    const withheld = withholding(document, { includeHidden });
    const pages = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.filter((node) => !withheld.has(node.id.value)) }));
    const components = document.components.map((component) => ({ ...component, nodes: component.nodes.filter((node) => !withheld.has(node.id.value)) }));
    return { ...document, manifest: { ...document.manifest, pages }, components };
  };

  /** Everything that belongs to one reading of the file. Proposals made for an earlier one do not survive it. */
  const openSession = (document: Document) => {
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    // No provider: there is no real renderer in the CLI, so `render` is not offered (no mock output).
    const shared = { approval: { permissions: approvals, issued_by: "host" }, includeHidden, files: () => Object.keys(file.assets()) };
    const defaults = buildDefaultTools(store, null, engine, {
      ...shared,
      beforeCommit: (next) => guarded(() => file.save(next as Document)),
    });
    const offered = [
      ...defaults,
      ...buildDocumentWideTools(store, engine, { ...shared, runBounded }),
      ...buildSiteFileTools(store, engine, shared),
    ];
    const connected = channel ? connectApprovals(offered, { channel, store, engine, approvals, actorId }) : { tools: offered, close: () => {} };
    const registered = connected.tools.map((tool) =>
      !ASSERTS_FILE.has(tool.name)
        ? tool
        : {
            ...tool,
            handler: (async (args, session) => {
              // Before the approval is used up; `save` checks again.
              guarded(() => file.assertUnchanged());
              return tool.handler(args, session);
            }) satisfies typeof tool.handler,
          },
    );
    for (const tool of registered) {
      server.registerTool(tool);
      // An icon or a shape that is inserted or changed is a proposal like any other.
      if (tool.name === "propose") {
        server.registerTool(buildIconTool(() => seen(store.getDocument()), loadIconSets, tool));
        server.registerTool(buildShapeTool(() => seen(store.getDocument()), tool));
        if (outlineEngine?.outlineStroke && outlineEngine.flatten) {
          const engine = { outlineStroke: outlineEngine.outlineStroke, flatten: outlineEngine.flatten };
          server.registerTool(buildOutlineTool(() => store.getDocument(), tool, engine, { includeHidden }));
        }
      }
    }
    server.registerTool(buildInspectTool(store, { includeHidden, assets: file.assets() }));
    server.registerTool(buildValuesTool(store, { includeHidden }));
    const propose = registered.find((tool) => tool.name === "propose")!;
    for (const tool of buildFontTools(store, propose, letterSource(() => file.assets(), engineFonts(undefined)), { includeHidden })) server.registerTool(tool);
    return { store, engine, close: connected.close };
  };
  let session = openSession(await file.load());

  server.registerTool({
    name: "reload",
    version: "1.0.0",
    description: "Read the document file again after it was changed outside this server. Open proposals are dropped; writes nothing",
    inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    requiredScope: "preview",
    handler: async () => {
      const document = await file.load();
      session.close();
      session = openSession(document);
      return { revision: session.store.getRevision(), document_id: document.manifest.document_id.value, title: document.manifest.title };
    },
  });
  const { buildCheckSiteTool, LAYOUT_NOT_CHECKED } = await import("./checkSite");
  server.registerTool(buildCheckSiteTool(() => session.store.getDocument(), { includeHidden, layout: (document) => engineLayout(document, undefined, LAYOUT_NOT_CHECKED) }));
  server.registerTool({
    name: "audit",
    version: "1.0.0",
    description: "Run quality rules over the current revision and return status and findings (read-only)",
    inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    requiredScope: "preview",
    handler: async () => {
      const current = session.store.getDocument();
      const report = generateHandoffReport(current as any, {
        // The design-system check names only what the agent may see; `mayTell` still drops what it cannot tell.
        qualityOptions: {
          layoutProjections: await engineLayout(current, undefined),
          excluded: new Set([...withheldLayerIds(current, { includeHidden }), ...withholding(current as Document, { includeHidden }).library.layers]),
        },
        includeQuality: true,
        includeExport: false,
        includeUnresolved: true,
        failOnErrors: true,
      });
      // The rules run over the whole document; what they say about withheld layers is not passed on. Without the
      // export, `findings` are the quality issues one for one, and only those say which layers they are about.
      const withheld = withholding(current as Document, { includeHidden });
      const findings = report.qualityReport.issues.flatMap((issue, at) => (mayTell(issue, withheld) ? [report.findings[at]!] : []));
      const told = new Set(findings.map((finding) => `${finding.ruleId} ${finding.message}`));
      return {
        revision: current.manifest.revision,
        status: findings.some((f) => f.severity === "error") ? "blocked" : findings.some((f) => f.severity === "warning") ? "partial" : "complete",
        finding_count: findings.length,
        findings: findings.slice(0, 100),
        unresolved_count: report.unresolved.filter((item) => told.has(`${item.ruleId} ${item.message}`)).length,
        truncated: findings.length > 100,
        ...withheld.notice,
      };
    },
  });
  const { pictureTool, encodersBeside } = await import("./picture");
  const drawing = { document: () => session.store.getDocument() as Document, assets: () => file.assets(), engine: () => openEngine(undefined), encoders: encodersBeside(enginePath(undefined)), includeHidden };
  server.registerTool(pictureTool(drawing));
  server.registerTool((await import("./exportAll")).exportAllTool(drawing));
  server.registerTool((await import("./exportAssets")).exportAssetsTool(drawing));
  return {
    server,
    approvals,
    get store() { return session.store; },
    get engine() { return session.engine; },
    close: () => session.close(),
  };
}

/** Parse `--command <exe> [--arg <a>]...` for `mcp connect`. */
function parseConnectArgs(args: string[]): { command?: string; args: string[] } {
  const out: string[] = [];
  let command: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--command") command = args[++i];
    else if (args[i] === "--arg") out.push(args[++i] ?? "");
  }
  return { command, args: out };
}

/**
 * `mcp connect`: start a stdio MCP server as a child process (no shell, minimal env),
 * list its validated tools and exit. Output is data only.
 */
async function cmdMcpConnect(args: string[]): Promise<number> {
  const parsed = parseConnectArgs(args);
  if (!parsed.command) {
    console.error("Error: mcp connect requires --command <executable> [--arg <value>]...");
    return EXIT_FATAL;
  }
  const { createConnectionRegistry } = await import("@layouthero/mcp-client");
  const { nodeStdioLauncher } = await import("./stdioLauncher");
  const registry = createConnectionRegistry({ stdioLauncher: nodeStdioLauncher });
  const conn = registry.register("stdio", undefined, undefined, { command: parsed.command, args: parsed.args });
  try {
    const client = await registry.connect(conn.id);
    const tools = await client.listTools();
    printJson({ tools: tools.map((t) => ({ name: t.name, description: t.description })) });
    registry.disconnect(conn.id);
    return EXIT_SUCCESS;
  } catch (err: any) {
    registry.disconnect(conn.id);
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

function numberFlag(args: string[], name: string, fallback: number, min: number, max: number): number {
  if (!args.includes(name)) return fallback;
  const text = flag(args, name) ?? "";
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

/** `mcp serve --http`. Runs until the person stops it. */
async function serveRemote(args: string[], file: string, channel: ApprovalChannel): Promise<number> {
  const { createToken, DEFAULT_ACCESS_MINUTES, MAX_ACCESS_MINUTES, serveHttp, tokenHash } = await import("./httpTransport");
  const port = numberFlag(args, "--port", 0, 0, 65_535);
  const minutes = numberFlag(args, "--minutes", DEFAULT_ACCESS_MINUTES, 1, MAX_ACCESS_MINUTES);
  if (process.stdout.isTTY !== true) {
    throw new Error("NOT_INTERACTIVE: --http shows its access token once on a terminal; output must not be redirected to a file or a program");
  }
  const { server, close } = await buildMcpServeServer(file, channel, true, args.includes("--include-hidden"));
  const id = randomBytes(4).toString("hex");
  const expiresAt = Date.now() + minutes * 60_000;
  const token = createToken();
  const stopped = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => resolve());
  });
  let endpoint: Awaited<ReturnType<typeof serveHttp>> | undefined;
  try {
    endpoint = await serveHttp(server, port, { tokenHash: tokenHash(token), expiresAt, isGranted: () => channel.remote(id) !== null });
    channel.addRemote({ id, url: endpoint.url, started_at: new Date().toISOString(), expires_at: new Date(expiresAt).toISOString() });
    console.log(`MCP server for programs on this computer: ${endpoint.url}`);
    console.log(`Access token (shown only now): ${token}`);
    console.log("Send it in the header \"Authorization: Bearer <token>\", never in an address. It lets a program read this document and propose changes; you still approve each change with: layouthero mcp approvals");
    console.log(`Access ${id} ends at ${new Date(expiresAt).toISOString()}. End it sooner: layouthero mcp remote revoke ${id} --file <document>. Stop the server: Ctrl+C.`);
    await stopped;
    return EXIT_SUCCESS;
  } finally {
    await endpoint?.close();
    channel.removeRemote(id);
    close();
  }
}

/** The messages of a client, one on each line. Only a line feed ends one: JSON may hold U+2028, at which `readline` cuts. */
export async function* messageLines(input: AsyncIterable<string>): AsyncGenerator<string> {
  let held: string[] = [];
  for await (const chunk of input) {
    const [first, ...others] = chunk.split("\n");
    held.push(first!);
    for (const next of others) {
      yield held.join("");
      held = [next];
    }
  }
  if (held.join("")) yield held.join("");
}

async function cmdMcpServe(args: string[] = []): Promise<number> {
  const fileIndex = args.indexOf("--file");
  const file = fileIndex >= 0 ? args[fileIndex + 1] : undefined;
  if (!file) {
    console.error("Error: mcp serve requires --file <design>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { serveStdio } = await import("@layouthero/mcp");
    const { ApprovalChannel } = await import("./approvals");
    if (args.includes("--http")) return await serveRemote(args, file, new ApprovalChannel(file));
    const { server, close } = await buildMcpServeServer(file, new ApprovalChannel(file), false, args.includes("--include-hidden"));
    try {
      await serveStdio(server, {
        lines: messageLines(process.stdin.setEncoding("utf8")),
        writeLine: (line) => process.stdout.write(`${line}\n`),
      });
    } finally {
      close();
    }
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdMcpApprovals(args: string[]): Promise<number> {
  const file = flag(args, "--file");
  const [action, proposalId] = args.filter((arg, index) => arg !== "--file" && args[index - 1] !== "--file");
  if (!file || !action) {
    console.error("Error: mcp approvals requires an action and --file <design>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { runApprovals } = await import("./approvals");
    await runApprovals({ action, proposalId, file });
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdMcpRemote(args: string[]): Promise<number> {
  const file = flag(args, "--file");
  const [action, id] = args.filter((arg, index) => arg !== "--file" && args[index - 1] !== "--file");
  if (!file || !action) {
    console.error("Error: mcp remote requires an action and --file <design>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { runRemote } = await import("./approvals");
    runRemote({ action, id, file }, (line) => console.log(line));
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdCheckSite(args: string[]): Promise<number> {
  const file = args[0];
  if (!file) {
    console.error("Error: check-site requires <file>");
    printUsage();
    return EXIT_FATAL;
  }
  try {
    const { document, assetHashes } = await readValidDesign(file);
    const { runCheckSite, LAYOUT_NOT_CHECKED } = await import("./checkSite");
    runCheckSite({ document, assetHashes, layoutProjections: await engineLayout(document, flag(args, "--engine"), LAYOUT_NOT_CHECKED) }, args.slice(1), (line) => console.log(line));
    return EXIT_SUCCESS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdCode(args: string[]): Promise<number> {
  const [action, ...rest] = args;
  try {
    const code = await import("./code");
    const print = (line: string): void => console.log(line);
    if (action === "import") return (await (await import("./codeImport")).runImport(rest, print)) ? EXIT_SUCCESS : EXIT_FINDINGS;
    if (action === "apply") {
      const { processTerminal } = await import("./approvals");
      return (await code.runApply(rest, processTerminal())) ? EXIT_SUCCESS : EXIT_FINDINGS;
    }
    if (action === "compare") {
      const fontDir = join(dirname(fileURLToPath(import.meta.url)), "../../../benchmarks/native/text/fonts");
      const { document, assets = {} } = await readValidDesign(rest[0] ?? "");
      return (await (await import("./compare")).runCompare({ document, assets, fontDir }, rest.slice(1), print)) ? EXIT_SUCCESS : EXIT_FINDINGS;
    }
    const run = action === "check" ? code.runCheck : action === "propose" ? code.runPropose : null;
    if (!run || !rest[0]) throw new Error("code requires check, propose, apply, import or compare, and a file");
    const { document } = await readValidDesign(rest[0]);
    const exported = action === "propose" ? forExport(document, rest) : { document };
    return run(exported.document, rest.slice(1), print) ? EXIT_SUCCESS : EXIT_FINDINGS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdFonts(args: string[]): Promise<number> {
  const [action, ...rest] = args;
  try {
    const fonts = await import("./fonts");
    if (action === "missing") return (await fonts.runFontsMissing(rest, (line) => console.log(line))) ? EXIT_SUCCESS : EXIT_FINDINGS;
    if (action !== "replace") throw new Error("fonts requires missing or replace, and a file");
    const { processTerminal } = await import("./approvals");
    return (await fonts.runFontsReplace(rest, processTerminal(), engineFonts(flag(rest, "--engine")))) ? EXIT_SUCCESS : EXIT_FINDINGS;
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdCheck(args: string[]): Promise<number> {
  const approve = args[0] === "approve";
  const [file, ...rest] = approve ? args.slice(1) : args;
  try {
    if (!file) throw new Error("check requires <design>");
    const { document, assets = {} } = await readValidDesign(file);
    const engine = await openEngine(flag(rest, "--engine"));
    if (!engine) throw new Error("the check draws with the engine: set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine");
    try {
      const check = await import("./check");
      const input = { document, assets, engine };
      if (!approve) return check.runDesignCheck(input, rest, (line) => console.log(line)) ? EXIT_SUCCESS : EXIT_FINDINGS;
      const { processTerminal } = await import("./approvals");
      return (await check.runApproveBaseline(input, rest, processTerminal())) ? EXIT_SUCCESS : EXIT_FINDINGS;
    } finally {
      engine.dispose();
    }
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdPicture(args: string[]): Promise<number> {
  const [file, ...rest] = args;
  try {
    if (!file || file.startsWith("--")) throw new Error("picture requires <design>");
    const out = flag(rest, "--out");
    if (!out) throw new Error("--out is required");
    const { document, assets = {} } = await readValidDesign(file);
    const engine = await openEngine(flag(rest, "--engine"));
    if (!engine) throw new Error("the picture is drawn with the engine: set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine");
    try {
      const { runPicture, encodersBeside } = await import("./picture");
      await runPicture({ document, assets, engine, encoders: encodersBeside(enginePath(flag(rest, "--engine"))) }, rest, out, (line) => console.log(line), (left) => console.error(leftOutNotice(left)));
      return EXIT_SUCCESS;
    } finally {
      engine.dispose();
    }
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdExportAll(args: string[]): Promise<number> {
  const [file, ...rest] = args;
  try {
    if (!file || file.startsWith("--")) throw new Error("export-all requires <design>");
    const out = flag(rest, "--out");
    if (!out) throw new Error("--out is required");
    const { document, assets = {} } = await readValidDesign(file);
    const engine = await openEngine(flag(rest, "--engine"));
    if (!engine) throw new Error("the pictures are drawn with the engine: set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine");
    try {
      const [{ runExportAll }, { encodersBeside }] = await Promise.all([import("./exportAll"), import("./picture")]);
      const whole = await runExportAll({ document, assets, engine, encoders: encodersBeside(enginePath(flag(rest, "--engine"))) }, rest, out, (line) => console.log(line));
      return whole ? EXIT_SUCCESS : EXIT_FINDINGS;
    } finally {
      engine.dispose();
    }
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

async function cmdExportAssets(args: string[]): Promise<number> {
  const [file, ...rest] = args;
  try {
    if (!file || file.startsWith("--")) throw new Error("export-assets requires <design>");
    const out = flag(rest, "--out");
    if (!out) throw new Error("--out is required");
    const { document, assets = {} } = await readValidDesign(file);
    const engine = await openEngine(flag(rest, "--engine"));
    if (!engine) throw new Error("the pictures are drawn with the engine: set LAYOUTHERO_ENGINE_WASM=<lh_adapter.wasm>, or pass --engine");
    try {
      const [{ runExportAssets }, { encodersBeside }] = await Promise.all([import("./exportAssets"), import("./picture")]);
      const whole = await runExportAssets({ document, assets, engine, encoders: encodersBeside(enginePath(flag(rest, "--engine"))) }, rest, out, (line) => console.log(line));
      return whole ? EXIT_SUCCESS : EXIT_FINDINGS;
    } finally {
      engine.dispose();
    }
  } catch (err: any) {
    console.error(`Error: ${err.message}`);
    return EXIT_FATAL;
  }
}

const COMMANDS: Record<string, (args: string[]) => Promise<number>> = {
  init: cmdInit,
  inspect: cmdInspect,
  values: cmdValues,
  audit: cmdAudit,
  export: cmdExport,
  tokens: cmdTokens,
  bundle: cmdBundle,
  check: cmdCheck,
  fonts: cmdFonts,
  picture: cmdPicture,
  "export-all": cmdExportAll,
  "export-assets": cmdExportAssets,
  "check-site": cmdCheckSite,
  code: cmdCode,
  icons: cmdIcons,
  shapes: cmdShapes,
  outline: cmdOutline,
  flatten: cmdFlatten,
  "site-files": cmdSiteFiles,
  mcp: async (args: string[]) => {
    if (args[0] === "serve") return cmdMcpServe(args.slice(1));
    if (args[0] === "approvals") return cmdMcpApprovals(args.slice(1));
    if (args[0] === "remote") return cmdMcpRemote(args.slice(1));
    if (args[0] === "connect") return cmdMcpConnect(args.slice(1));
    console.error("Error: unknown mcp subcommand");
    printUsage();
    return EXIT_FATAL;
  },
};

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  if (!command || command === "--help" || command === "-h") {
    printUsage();
    return EXIT_SUCCESS;
  }
  if (command === "--version" || command === "-v") {
    console.log(`layouthero ${rootPackage.version}`);
    return EXIT_SUCCESS;
  }
  // Beside the command or its subcommand; further on it can be a value.
  const asksHelp = (arg: string | undefined) => arg === "--help" || arg === "-h";
  if (COMMANDS[command] && (asksHelp(args[0]) || (!args[0]?.startsWith("-") && asksHelp(args[1])))) {
    printUsage();
    return EXIT_SUCCESS;
  }
  const handler = COMMANDS[command];
  if (!handler) {
    console.error(`Error: unknown command "${command}"`);
    printUsage();
    return EXIT_FATAL;
  }
  return handler(args);
}

// Compare real paths: argv[1] keeps symlinks (installed bin shims) and raw spaces,
// while import.meta.url is a percent-encoded file:// URL of the resolved file.
function isMainModule(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

const isMain = isMainModule(import.meta.url, process.argv[1]);

/** Resolves when what was written has left the process: a pipe takes a long text in parts. */
const written = (stream: NodeJS.WriteStream): Promise<void> =>
  new Promise((done) => {
    // A reader that went away (`| head`) is no reason to stay.
    stream.once("error", () => done());
    stream.write("", () => done());
  });

/** `process.exit` alone drops what a pipe has not taken yet. */
async function leave(code: number): Promise<void> {
  await Promise.all([written(process.stdout), written(process.stderr)]);
  process.exit(code);
}

if (isMain) {
  main(process.argv.slice(2))
    .then(leave)
    .catch((err: any) => {
      console.error(`Fatal: ${err.message}`);
      return leave(EXIT_FATAL);
    });
}

export { isMainModule, main, cmdInit, cmdInspect, cmdValues, cmdAudit, cmdExport, cmdBundle, cmdCode, cmdMcpServe, cmdMcpConnect, buildMcpServeServer, DocumentFile, EXIT_SUCCESS, EXIT_FATAL };
