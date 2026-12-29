// X.20: `layouthero check`: draws every screen of a design with the engine and compares it with pictures a
// person approved. For CI: the report names changed tokens and affected screens, and the exit code is 2
// until somebody approves. The approval is a typed phrase on a terminal, never a flag.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { hiddenLayers, type Document, type Token } from "@layouthero/core";
import { layersLeftOut, type RustRenderer } from "@layouthero/renderer";
import type { ApprovalTerminal } from "./approvals";
import { need, one, readInside, writeNewFolder } from "./args";
import { safeText } from "./changePreview";
import { framed } from "./compare";
import { imagesNotDrawn, imagesNotDrawnLines, imageType, type ImageNotDrawn } from "./images";
import { decodePng, encodePng, markChanges, withHeight, type Picture } from "./png";
import { gitIdentity } from "./repository";

const SCHEMA = "layouthero-design-baseline-v1";
const MAX_HEIGHT = 16_000;
const MAX_PICTURE_BYTES = 64 * 1024 * 1024;

interface Screen {
  id: string;
  page: string;
  frame: string;
  width: number;
  height: number;
  file: string;
  sha256: string;
}

interface Baseline {
  schema: typeof SCHEMA;
  title: string;
  revision: number;
  tokens: Token[];
  screens: Screen[];
  /** Of the content above. A picture or value changed by hand no longer fits it. */
  digest: string;
  approval: { by: string; at: string; digest: string };
}

interface Drawn {
  screen: Screen;
  picture: Picture;
  png: Uint8Array;
}

export interface CheckInput {
  document: Document;
  assets: Record<string, Uint8Array>;
  engine: RustRenderer;
}

export interface CheckReport {
  schema: "layouthero-design-check-v1";
  status: "same" | "changed" | "no-baseline" | "baseline-not-approved";
  title: string;
  revision: number;
  digest: string;
  tokens: Array<{ name: string; id: string; before: string | null; after: string | null }>;
  screens: Array<{ id: string; page: string; frame: string; width: number; change: "changed" | "added" | "removed"; changed_pixels: number | null }>;
  unchanged_screens: number;
  /** Layers whose image the pictures show as a placeholder, and why. */
  images_not_drawn: ImageNotDrawn[];
  /** Layers the engine left out of the pictures altogether. */
  layers_not_drawn: Array<{ page: string; frame: string; layer: string }>;
  baseline: { approved_by: string | null; approved_at: string | null; changed_in_this_version: boolean; problems: string[] };
}

const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");
const digestOf = (content: Pick<Baseline, "title" | "revision" | "tokens" | "screens">): string =>
  sha256(JSON.stringify([content.title, content.revision, content.tokens, content.screens]));

function draw({ document, assets, engine }: CheckInput): { drawn: Drawn[]; images: ImageNotDrawn[]; layers: CheckReport["layers_not_drawn"] } {
  const unreadable = new Map<string, string>();
  for (const [ref, bytes] of Object.entries(assets)) {
    if (engine.registerAsset?.(ref, bytes).ok !== false) continue;
    unreadable.set(ref, imageType(bytes) === "image/svg+xml" ? "SVG: only the app can draw it, the command line cannot" : "the image file is damaged or of an unknown format");
  }
  const problem = (ref: string): string | null => (ref in assets ? unreadable.get(ref) ?? null : "the image is not in the design file");
  const images: ImageNotDrawn[] = [];
  const layers: CheckReport["layers_not_drawn"] = [];
  const out: Drawn[] = [];
  const hidden = hiddenLayers(document);
  for (const page of document.manifest.pages) {
    const { sections: _s, export_areas: _e, guides: _g, prototype: _p, ...drawable } = page;
    const nodes = page.nodes.map(({ layout_grids: _l, baseline_grid: _b, guides: _n, ...node }) => node);
    const clean: Document = { ...document, manifest: { ...document.manifest, pages: [{ ...drawable, nodes }] } };
    for (const id of page.ordered_root_ids) {
      const root = nodes.find((node) => node.id.value === id.value);
      if (!root || hidden(root)) continue;
      const width = Math.max(1, Math.ceil(root.geometry.width));
      const single = framed(clean, page.id.value, id.value, width);
      const box = engine.projectShapes(single, width, Math.max(1, Math.ceil(root.geometry.height))).nodes.find((node) => node.id === id.value);
      const height = Math.min(MAX_HEIGHT, Math.max(1, Math.ceil(box?.height ?? root.geometry.height)));
      const scene = engine.projectShapes(single, width, height);
      images.push(...imagesNotDrawn(single, problem));
      layers.push(...layersLeftOut(single, scene).map(({ name }) => ({ page: page.name, frame: root.name, layer: name })));
      const picture = { width, height, rgba: scene.rgba.slice() };
      const png = encodePng(picture);
      const key = `${page.id.value}/${id.value}`;
      out.push({ picture, png, screen: { id: key, page: page.name, frame: root.name, width, height, file: `${sha256(key).slice(0, 16)}.png`, sha256: sha256(png) } });
    }
  }
  if (out.length === 0) throw new Error("the design has no visible frame to draw");
  return { drawn: out, images, layers };
}

/** The baseline and what is wrong with it. A missing one is null; a damaged one is an error. */
function readBaseline(dir: string): { baseline: Baseline; pictures: Map<string, Picture>; problems: string[] } | null {
  if (!existsSync(join(dir, "baseline.json"))) return null;
  const text = readInside(dir, "baseline.json", MAX_PICTURE_BYTES);
  if (!text) throw new Error("baseline.json is a link or too large");
  const baseline: Baseline = JSON.parse(text.toString("utf8"));
  if (baseline?.schema !== SCHEMA || !Array.isArray(baseline.screens) || !Array.isArray(baseline.tokens)) throw new Error("baseline.json is not a LayoutHero baseline");
  const problems: string[] = [];
  if (digestOf(baseline) !== baseline.digest) problems.push("baseline.json was edited by hand");
  if (!baseline.approval?.by || baseline.approval.digest !== baseline.digest) problems.push("nobody approved this baseline");
  const pictures = new Map<string, Picture>();
  for (const screen of baseline.screens) {
    const png = /^[0-9a-f]{16}\.png$/.test(screen.file) ? readInside(dir, screen.file, MAX_PICTURE_BYTES) : null;
    if (!png || sha256(png) !== screen.sha256) problems.push(`the picture of "${screen.page} / ${screen.frame}" is missing or was replaced without approval`);
    else pictures.set(screen.id, decodePng(png));
  }
  return { baseline, pictures, problems };
}

const tokenText = (token: Token | undefined, all: Token[]): string | null => {
  if (!token) return null;
  const alias = token.alias ? all.find((item) => item.id.value === token.alias!.value)?.name ?? token.alias.value : null;
  return alias ? `alias of ${alias}` : JSON.stringify(token.value);
};

interface Comparison {
  report: CheckReport;
  pictures: Record<string, Uint8Array>;
  drawn: Drawn[];
}

function compare(input: CheckInput, dir: string, previousDir: string | undefined): Comparison {
  const { document } = input;
  const { drawn, images, layers } = draw(input);
  const known = readBaseline(dir);
  const content = { title: document.manifest.title, revision: document.manifest.revision, tokens: document.tokens, screens: drawn.map((item) => item.screen) };
  const pictures: Record<string, Uint8Array> = {};
  const screens: CheckReport["screens"] = [];
  for (const { screen, picture, png } of drawn) {
    const base = known?.pictures.get(screen.id);
    const row = { id: screen.id, page: screen.page, frame: screen.frame, width: screen.width };
    const name = screen.file.replace(".png", "");
    if (!base) {
      screens.push({ ...row, change: "added", changed_pixels: null });
      pictures[`${name}-after.png`] = png;
      continue;
    }
    let changed = 0;
    if (base.width !== picture.width) changed = picture.width * picture.height;
    else {
      const height = Math.max(base.height, picture.height);
      const [a, b] = [withHeight(base, height), withHeight(picture, height)];
      for (let i = 0; i < a.rgba.length; i += 4) if (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2] || a.rgba[i + 3] !== b.rgba[i + 3]) changed += 1;
      if (changed > 0) pictures[`${name}-changes.png`] = encodePng(markChanges(a, b, 0));
    }
    if (changed === 0) continue;
    screens.push({ ...row, change: "changed", changed_pixels: changed });
    pictures[`${name}-before.png`] = encodePng(base);
    pictures[`${name}-after.png`] = png;
  }
  const now = new Set(drawn.map((item) => item.screen.id));
  for (const screen of known?.baseline.screens ?? []) {
    if (!now.has(screen.id)) screens.push({ id: screen.id, page: screen.page, frame: screen.frame, width: screen.width, change: "removed", changed_pixels: null });
  }

  const before = known?.baseline.tokens ?? [];
  const tokens: CheckReport["tokens"] = [];
  if (known) {
    for (const id of new Set([...before, ...document.tokens].map((token) => token.id.value))) {
      const old = before.find((token) => token.id.value === id);
      const next = document.tokens.find((token) => token.id.value === id);
      const [a, b] = [tokenText(old, before), tokenText(next, document.tokens)];
      if (a !== b || old?.name !== next?.name) tokens.push({ id, name: next?.name ?? old!.name, before: a, after: b });
    }
  }
  const problems = [...(known?.problems ?? [])];
  let moved = false;
  if (previousDir !== undefined && known) {
    const previous = readBaseline(previousDir);
    moved = previous !== null && previous.baseline.digest !== known.baseline.digest;
    if (moved && previous!.baseline.approval?.at === known.baseline.approval?.at) problems.push("the baseline changed but its approval is the old one");
  }
  const status = !known ? "no-baseline" : problems.length > 0 ? "baseline-not-approved" : screens.length > 0 || tokens.length > 0 ? "changed" : "same";
  return {
    drawn, pictures,
    report: {
      schema: "layouthero-design-check-v1", status, title: document.manifest.title, revision: document.manifest.revision, digest: digestOf(content), tokens, screens,
      unchanged_screens: drawn.length - screens.filter((screen) => screen.change !== "removed").length,
      images_not_drawn: images,
      layers_not_drawn: layers,
      baseline: { approved_by: known?.baseline.approval?.by ?? null, approved_at: known?.baseline.approval?.at ?? null, changed_in_this_version: moved, problems },
    },
  };
}

const cell = (value: string): string => safeText(value).replaceAll("|", "\\|").replaceAll("<", "&lt;").replaceAll("`", "'");

function markdown(report: CheckReport): string[] {
  const title: Record<CheckReport["status"], string> = {
    same: "Design check: no differences",
    changed: "Design check: differences need approval",
    "no-baseline": "Design check: no approved pictures yet",
    "baseline-not-approved": "Design check: the approved pictures were changed without approval",
  };
  const lines = [`# ${title[report.status]}`, "", `${cell(report.title)}, revision ${report.revision}. Unchanged screens: ${report.unchanged_screens}.`];
  for (const problem of report.baseline.problems) lines.push("", `**${cell(problem)}**`);
  if (report.baseline.changed_in_this_version) lines.push("", `The approved pictures themselves changed in this version; approved by ${cell(report.baseline.approved_by ?? "nobody")} at ${cell(report.baseline.approved_at ?? "-")}.`);
  if (report.tokens.length > 0) {
    lines.push("", "## Changed tokens", "", "| Token | Approved | Now |", "| --- | --- | --- |");
    for (const token of report.tokens) lines.push(`| ${cell(token.name)} | ${cell(token.before ?? "(none)")} | ${cell(token.after ?? "(deleted)")} |`);
  }
  if (report.screens.length > 0) {
    lines.push("", "## Affected screens", "", "| Page | Screen | Width | Change |", "| --- | --- | --- | --- |");
    for (const screen of report.screens) lines.push(`| ${cell(screen.page)} | ${cell(screen.frame)} | ${screen.width} px | ${screen.change}${screen.changed_pixels === null ? "" : `, ${screen.changed_pixels} pixels`} |`);
  }
  lines.push(...imagesNotDrawnLines(report.images_not_drawn));
  if (report.layers_not_drawn.length > 0) {
    lines.push("", "## Layers not in the pictures", "", "| Page | Screen | Layer |", "| --- | --- | --- |");
    for (const gap of report.layers_not_drawn) lines.push(`| ${cell(gap.page)} | ${cell(gap.frame)} | ${cell(gap.layer)} |`);
  }
  if (report.status !== "same") lines.push("", "A person approves the new pictures with: `layouthero check approve <design> --baseline <dir>`");
  return lines;
}

/** `check`: never writes the baseline. True only when every screen and token is as approved. */
export function runDesignCheck(input: CheckInput, args: string[], print: (line: string) => void): boolean {
  const out = need(args, "--out");
  const { report, pictures } = compare(input, need(args, "--baseline"), one(args, "--previous"));
  const lines = markdown(report);
  writeNewFolder(out, { ...pictures, "report.json": `${JSON.stringify(report, null, 2)}\n`, "report.md": `${lines.join("\n")}\n` });
  for (const line of lines) print(line);
  return report.status === "same";
}

const fingerprint = (dir: string): string => {
  if (!existsSync(dir)) return "";
  return readdirSync(dir).sort().map((name) => `${name}:${sha256(readFileSync(join(dir, name)))}`).join("\n");
};

/** `check approve`: a person reads the differences and types a phrase that names this exact content. */
export async function runApproveBaseline(input: CheckInput, args: string[], terminal: ApprovalTerminal): Promise<boolean> {
  const { print } = terminal;
  const dir = resolve(need(args, "--baseline"));
  if (existsSync(dir)) {
    if (!lstatSync(dir).isDirectory()) throw new Error("the baseline folder is a link or a file");
    const foreign = readdirSync(dir, { withFileTypes: true }).filter((entry) => !entry.isFile() || !/^(baseline\.json|[0-9a-f]{16}\.png)$/.test(entry.name));
    if (foreign.length > 0) throw new Error(`${safeText(foreign[0]!.name)} in the baseline folder is not part of a baseline; nothing was changed`);
  }
  const { report, drawn } = compare(input, dir, undefined);
  for (const line of markdown(report)) print(line);
  if (report.status === "same") {
    print("Nothing to approve.");
    return true;
  }
  if (!terminal.interactive) throw new Error("NOT_INTERACTIVE: only a person at a terminal can approve; nothing was changed");
  const by = one(args, "--by") ?? gitIdentity().name;
  const seen = fingerprint(dir);
  const phrase = `approve ${report.digest.slice(0, 8)}`;
  const answer = await terminal.ask(`Type "${phrase}" to make these ${drawn.length} pictures the approved ones, as ${safeText(by)}: `);
  if (answer.trim() !== phrase) {
    print("Not approved. Nothing was changed.");
    return false;
  }
  if (fingerprint(dir) !== seen) throw new Error("the baseline changed while you were reading; nothing was written, run approve again");
  const { title, revision } = input.document.manifest;
  const baseline: Baseline = { schema: SCHEMA, title, revision, tokens: input.document.tokens, screens: drawn.map((item) => item.screen), digest: report.digest, approval: { by, at: new Date().toISOString(), digest: report.digest } };
  const files: Record<string, string | Uint8Array> = { "baseline.json": `${JSON.stringify(baseline, null, 2)}\n` };
  for (const item of drawn) files[item.screen.file] = item.png;
  const fresh = `${dir}.lh-new-${process.pid}`;
  writeNewFolder(fresh, files);
  const old = `${dir}.lh-old-${process.pid}`;
  if (existsSync(dir)) renameSync(dir, old);
  try {
    renameSync(fresh, dir);
  } catch (err) {
    if (existsSync(old)) renameSync(old, dir);
    rmSync(fresh, { recursive: true, force: true });
    throw err;
  }
  rmSync(old, { recursive: true, force: true });
  print(`Approved by ${safeText(by)}. Commit ${dir} with the design.`);
  return true;
}
