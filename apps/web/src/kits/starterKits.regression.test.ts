/**
 * @vitest-environment node
 *
 * M2-06.01: frozen layout, token and component regressions for the three starter kits at the
 * contract widths, on the real WASM engine. Tolerances: geometry 0.01 px, pixels and IDs exact.
 * The baseline is __fixtures__/starter-kits.baseline.json; after an intended change regenerate it
 * with `M2_06_WRITE=1` and review the diff like code.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, TEXT_PARAGRAPH_FEATURE, fromJson, toJson, unpackArchive, type Document } from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildStarterKitArchiveEntries, getStarterKit, type StarterKitId } from "./starterKits.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const baselinePath = path.join(here, "__fixtures__/starter-kits.baseline.json");
const WIDTHS = [320, 390, 768, 1440];
const KITS: StarterKitId[] = ["kit-saas", "kit-commerce", "kit-mobile"];
const TOLERANCE_PX = 0.01;

type Box = [id: string, x: number, y: number, width: number, height: number];
interface Frame {
  boxes: Box[];
  pixels: string;
}
type Baseline = Record<string, Record<string, Frame>>;

const write = process.env.M2_06_WRITE === "1";
const baseline: Baseline = write || !fs.existsSync(baselinePath) ? {} : (JSON.parse(fs.readFileSync(baselinePath, "utf8")) as Baseline);
const measured: Baseline = {};

let renderer: Awaited<ReturnType<typeof openRustRenderer>> | null = null;

beforeAll(async () => {
  if (fs.existsSync(wasmPath)) renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  else if (process.env.CI) throw new Error("missing lh_adapter.wasm");
});

afterAll(() => {
  renderer?.dispose();
  if (write) fs.writeFileSync(baselinePath, `${JSON.stringify(measured, null, 1)}\n`);
});

function frame(document: Document, width: number): Frame {
  // The height the canvas uses for a fixed preview width.
  const scene = renderer!.projectShapes(document, width, Math.round((width * 9) / 16));
  return {
    boxes: scene.nodes.map((node): Box => [node.id, +node.x.toFixed(3), +node.y.toFixed(3), +node.width.toFixed(3), +node.height.toFixed(3)]),
    pixels: createHash("sha256").update(scene.rgba).digest("hex"),
  };
}

/** Readable differences between two frames; empty when they agree within the tolerance. */
export function frameDifferences(expected: Frame, actual: Frame): string[] {
  const out: string[] = [];
  const found = new Map(actual.boxes.map((box) => [box[0], box]));
  for (const [id, ...box] of expected.boxes) {
    const got = found.get(id);
    if (!got) out.push(`${id}: missing`);
    else if (box.some((value, index) => Math.abs(value - (got[index + 1] as number)) > TOLERANCE_PX)) {
      out.push(`${id}: expected ${box.join(",")} got ${got.slice(1).join(",")}`);
    }
    found.delete(id);
  }
  for (const id of found.keys()) out.push(`${id}: unexpected layer`);
  if (expected.pixels !== actual.pixels) out.push(`pixels: expected ${expected.pixels.slice(0, 12)} got ${actual.pixels.slice(0, 12)}`);
  return out;
}

const ids = (document: Document) => ({
  nodes: document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.id.value)),
  tokens: document.tokens.map((token) => token.id.value),
  components: document.components.map((component) => component.id.value),
});

describe.each(KITS)("M2-06.01 %s", (kitId) => {
  it("matches the frozen geometry and pixels, also after being saved and opened", async (ctx) => {
    if (!renderer) return ctx.skip();
    const original = getStarterKit(kitId)!.document;
    const built = await buildStarterKitArchiveEntries(kitId);
    const opened = await unpackArchive(built.entries);
    expect(opened.errors).toEqual([]);
    const reopened = opened.archive!.document;
    expect(ids(reopened)).toEqual(ids(original));
    expect(reopened.tokens).toEqual(original.tokens);
    expect(reopened.components).toEqual(original.components);

    measured[kitId] = {};
    for (const width of WIDTHS) {
      const before = frame(original, width);
      measured[kitId][width] = before;
      expect(frameDifferences(before, frame(reopened, width)), `saved and opened at ${width}`).toEqual([]);
      if (!write) expect(frameDifferences(baseline[kitId]![width]!, before), `baseline at ${width}`).toEqual([]);
    }
  });

  it("opens a project saved before alignment and line height had an effect, and loses nothing", () => {
    const { document } = getStarterKit(kitId)!;
    const now = JSON.parse(toJson(document)) as { manifest: { required_features?: string[] } };
    expect(now.manifest.required_features).toContain(TEXT_PARAGRAPH_FEATURE);
    // An earlier build wrote the same values without declaring them.
    const old = structuredClone(now);
    old.manifest.required_features = old.manifest.required_features!.filter((feature) => feature !== TEXT_PARAGRAPH_FEATURE);
    if (old.manifest.required_features.length === 0) delete old.manifest.required_features;
    const opened = fromJson(JSON.stringify(old));
    const texts = (d: Document) => [...d.manifest.pages, ...d.components].flatMap((part) => part.nodes.map((node) => node.text ?? null));
    expect(texts(opened)).toEqual(texts(document));
    expect(texts(opened).some((text) => text?.align === "center")).toBe(true);
    expect(JSON.parse(toJson(opened))).toEqual(now);
  });

  it("returns to the same frames when a variant change is undone", (ctx) => {
    if (!renderer) return ctx.skip();
    const store = new DocumentStore({ document: structuredClone(getStarterKit(kitId)!.document) });
    const instance = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!;
    const before = WIDTHS.map((width) => frame(store.getDocument(), width));
    const applied = store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "SetInstanceVariant", instance_id: instance.id, variant: { tone: "secondary" } }],
    });
    expect(applied.ok).toBe(true);
    expect(WIDTHS.map((width) => frame(store.getDocument(), width).pixels)).not.toEqual(before.map((entry) => entry.pixels));
    expect(store.undo().ok).toBe(true);
    WIDTHS.forEach((width, index) => {
      expect(frameDifferences(before[index]!, frame(store.getDocument(), width)), `after undo at ${width}`).toEqual([]);
    });
  });
});

describe("M2-06.01 the comparison itself", () => {
  it("reports a moved, a missing and a repainted layer", () => {
    const expected: Frame = { boxes: [["a", 0, 0, 10, 10], ["b", 1, 1, 2, 2]], pixels: "x".repeat(64) };
    const actual: Frame = { boxes: [["a", 0, 0.5, 10, 10]], pixels: "y".repeat(64) };
    expect(frameDifferences(expected, actual)).toHaveLength(3);
    expect(frameDifferences(expected, structuredClone(expected))).toEqual([]);
  });
});
