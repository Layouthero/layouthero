// Writes the project files of the optional layer fields added for V4.1 (packages/core/src/__fixtures__/v41-layers).
// One file per feature, built from a blank project through validated command batches only.
//
// Run from the repository root:
//   pnpm --filter @layouthero/cli exec rolldown ../../scripts/v41-layers/make-set.ts \
//     --platform node --format esm --dir <empty folder>
//   node <that folder>/make-set.js "$PWD"
//
// A file that exists is never written again: it proves that later builds keep what this one wrote.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  computeRequiredFeatures,
  packArchive,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type FillGradient,
  type Node,
  type Operation,
  type StrokeLayer,
} from "../../packages/core/src/index";

const ROOT = process.argv[2] ?? process.cwd();
const SET = "packages/core/src/__fixtures__/v41-layers";
const OUT = join(ROOT, SET);
const WHEN = "2026-12-24T00:00:00.000Z";
const WHITE = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;

function node(id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: kind === "text" ? INK : WHITE, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

const RAMP: FillGradient = {
  kind: "gradient",
  gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: { r: 200, g: 0, b: 90, a: 255 } }, { id: "b", offset: 1, color: { r: 0, g: 90, b: 200, a: 255 } }] },
};
const line = (id: string, over: Partial<StrokeLayer>): StrokeLayer => ({ id, visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 24, g: 27, b: 42, a: 255 }, ...over });
const text = (id: string, box: [number, number, number, number], characters: string, extra: Record<string, unknown> = {}): Node =>
  node(id, "text", "frame", box, { text: { characters, font_size: 16, font_id: PINNED_FONT_ID, ...extra } });
const create = (n: Node): Operation => ({ kind: "CreateNode", node: n, page_id: parseId("page-1") });

function document(name: string, operations: Operation[]): Document {
  const store = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId(`doc-${name}`), project_id: parseId(`proj-${name}`), title: name,
        created_at: WHEN, updated_at: WHEN, pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  const result = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [create(node("frame", "frame", null, [0, 0, 360, 240])), ...operations],
  });
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument();
}

const BUILDERS: Array<[string, () => Document]> = [
  ["text-spacing", () =>
    document("text-spacing", [
      create(text("narrow", [16, 16, 328, 24], "Tighter: zażółć gęślą jaźń", { letter_spacing: -1 })),
      create(text("wide", [16, 56, 328, 24], "Wider: zażółć gęślą jaźń", { letter_spacing: 4 })),
      create(text("none", [16, 96, 328, 24], "Zero is written as given", { letter_spacing: 0 })),
      create(text("arabic", [16, 136, 328, 32], "مرحبا بالعالم", { letter_spacing: 2 })),
      { kind: "CreateToken", token: { id: parseId("plain"), name: "Plain", kind: { kind: "typography" }, alias: null, value: { font_family: "Inter", font_size: 18, line_height: 28, font_weight: 400 } } },
      create(node("styled", "text", "frame", [16, 184, 328, 32], { text: { characters: "A style without letter spacing", font_size: 16, font_id: PINNED_FONT_ID, letter_spacing: 1.5 }, token_bindings: { typography: parseId("plain") } })),
    ])],
  ["layer-opacity", () =>
    document("layer-opacity", [
      create(node("card", "group", "frame", [16, 16, 160, 120], { paint: { kind: "none" }, opacity: 0.5 })),
      create(node("back", "rect", "card", [0, 0, 100, 80], { paint: INK })),
      create(node("front", "rect", "card", [40, 30, 100, 80], { paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 }, opacity: 0.8 })),
      create(node("nothing", "ellipse", "frame", [200, 16, 64, 64], { paint: INK, opacity: 0 })),
      create(text("faint", [16, 160, 328, 24], "Half of the ink: zażółć gęślą jaźń", {})),
      { kind: "UpdateNode", id: parseId("faint"), patch: { opacity: 0.35 } },
    ])],
  ["paint-strokes", () =>
    document("paint-strokes", [
      create(node("underline", "rect", "frame", [16, 16, 160, 40], { surface: { strokes: [line("a", { align: "inner", thickness: 3, sides: ["bottom"] })] } })),
      create(node("corners", "rect", "frame", [16, 72, 160, 80], { surface: { strokes: [line("a", { align: "center", thickness: 2, dash: [8, 4], dash_fit: "corners" })] } })),
      create(node("ring", "ellipse", "frame", [200, 16, 80, 80], { surface: { strokes: [line("a", { align: "outer", thickness: 6, paint: RAMP })] } })),
    ])],
  ["paint-clip", () =>
    document("paint-clip", [
      create(node("open", "frame", "frame", [16, 16, 120, 80], { clip_content: false })),
      create(node("badge", "ellipse", "open", [100, -16, 40, 40], { paint: INK })),
    ])],
  ["paint-on-content", () =>
    document("paint-on-content", [
      create(node("headline", "text", "frame", [16, 16, 328, 48], {
        text: { characters: "Gradient: zażółć gęślą jaźń", font_size: 24, font_id: PINNED_FONT_ID },
        surface: { on_content: true, fills: [{ id: "a", visible: true, opacity: 1, blend: "normal", paint: RAMP }], strokes: [line("a", { align: "outer", thickness: 1 })] },
      })),
    ])],
  ["page-canvas", () =>
    document("page-canvas", [
      create(node("card", "rect", "frame", [16, 16, 160, 120], { paint: INK })),
      { kind: "SetPageCanvas", id: parseId("page-1"), color: { r: 32, g: 34, b: 44, a: 255 } },
    ])],
  ["paint-letter-effects", () =>
    document("paint-letter-effects", [
      create(node("headline", "text", "frame", [16, 16, 328, 48], {
        text: { characters: "Shadow: zażółć gęślą jaźń", font_size: 24, font_id: PINNED_FONT_ID },
        surface: {
          on_content: true,
          shadows: [
            { id: "drop", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 2, offset_y: 3, color: { r: 0, g: 0, b: 0, a: 128 } },
            { id: "inner", visible: true, kind: "inner", blur: 0, spread: 0, offset_x: 1, offset_y: 1, color: { r: 255, g: 255, b: 255, a: 200 } },
          ],
          blur: { kind: "layer", radius: 1 },
        },
      })),
    ])],
  ["paint-blends", () =>
    document("paint-blends", [
      create(node("below", "rect", "frame", [16, 16, 160, 120], { paint: { kind: "solid", r: 40, g: 160, b: 220, a: 255 } })),
      create(node("layer", "rect", "frame", [96, 64, 160, 120], { paint: { kind: "solid", r: 230, g: 25, b: 100, a: 255 }, surface: { blend: { mode: "color-dodge", isolated: false } } })),
      create(node("fills", "rect", "frame", [200, 16, 120, 40], { surface: { fills: [{ id: "a", visible: true, opacity: 1, blend: "normal", paint: RAMP }, { id: "b", visible: true, opacity: 1, blend: "luminosity", paint: { kind: "solid", color: { r: 128, g: 128, b: 128, a: 255 } } }] } })),
    ])],
  ["paint-effects", () =>
    document("paint-effects", [
      create(node("glass", "rect", "frame", [16, 16, 160, 120], {
        paint: { kind: "solid", r: 255, g: 255, b: 255, a: 80 },
        surface: { shadows: [{ id: "a", visible: true, kind: "outer", behind: true, blur: 16, spread: 0, offset_x: 0, offset_y: 8, color: { r: 0, g: 0, b: 0, a: 128 } }] },
      })),
      create(node("soft", "rect", "frame", [200, 16, 120, 120], {
        paint: INK,
        surface: { blur: { kind: "layer", radius: 8, progressive: { x0: 0, y0: 0, x1: 0, y1: 1, start: 0 } }, more_blur: [{ kind: "background", radius: 6 }] },
      })),
    ])],
];

async function run(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const listFile = join(OUT, "set.json");
  const set: Array<Record<string, unknown>> = existsSync(listFile) ? JSON.parse(readFileSync(listFile, "utf8")).files : [];
  for (const [name, build] of BUILDERS) {
    if (existsSync(join(OUT, `${name}.lhproj`))) continue;
    const valid = validateStrict(build());
    if (!valid.ok) throw new Error(`${name}: ${valid.error.message}`);
    const packed = await packArchive({ document: valid.value, assets: {}, manifest: { assets: {} } });
    if (!packed.ok || !packed.bytes) throw new Error(`${name}: ${packed.errors.join("; ")}`);
    writeFileSync(join(OUT, `${name}.lhproj`), packed.bytes);
    writeFileSync(join(OUT, `${name}.json`), toJson(valid.value));
    set.push({ name, file: `${SET}/${name}.lhproj`, origin: "scripts/v41-layers/make-set.ts", stored: `${name}.json`, pictures: [], features: computeRequiredFeatures(valid.value) });
  }
  writeFileSync(listFile, `${JSON.stringify({ files: set }, null, 2)}\n`);
  const sha = (path: string): string => createHash("sha256").update(readFileSync(join(ROOT, path))).digest("hex");
  const listed = [...set.flatMap((entry) => [entry.file as string, `${SET}/${entry.stored as string}`]), `${SET}/set.json`];
  writeFileSync(join(OUT, "SHA256SUMS"), [...new Set(listed)].sort().map((path) => `${sha(path)}  ${path}\n`).join(""));
  console.log(`${set.length} project files in ${SET}`);
}

await run();
