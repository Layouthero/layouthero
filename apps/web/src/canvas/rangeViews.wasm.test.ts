/**
 * @vitest-environment node
 *
 * Layout off and on, group, ungroup and wrap, seen at every width: nothing moves in the view worked in, and in every
 * other range each layer keeps the size it had there. A side that says fill is the exception when a layout is switched
 * on: it fills, as the command leaves it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nodeForRange, parseId, type Document, type DocumentStore, type Layout, type Operation, type WidthOverrideSet } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { autoLayoutCommand } from "./autoLayout.ts";
import { groupSelectionCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { setLayoutCommand } from "./nodeCommand.ts";
import { projectWith, withAssistantLayouts, withRangeSizes } from "./rangeKeep.ts";
import { widthViewDocument } from "./widthViews.ts";
import type { CanvasBatch } from "./types.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const row: Layout = { kind: "row", gap: 8, padding, align: "start" };
const column: Layout = { kind: "column", gap: 8, padding, align: "start" };
const grid: Layout = { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start" };
/** One width of each range, the one the range is shown at; the width worked in stands for its own. */
const widths = (own: number, plain?: boolean) => (plain ? [own] : [own === 800 ? 800 : 768, own === 400 ? 400 : 390, 299]);

interface Variant {
  name: string;
  layout: Layout;
  a?: Record<string, unknown>;
  narrow?: WidthOverrideSet;
  phone?: WidthOverrideSet;
  /** A project without width ranges, as 0.5.1 has it. */
  plain?: true;
}

const percent = { size_rel: { width: { percent: 50, of: "parent" } } };
const VARIANTS: Variant[] = [
  { name: "width fill stored 60, fixed in a range", layout: row, a: { size_mode: ["fill", "fixed"], geometry: { x: 20, y: 20, width: 60, height: 30, rotation: 0 } }, narrow: { size_mode: ["fixed", "fixed"], size: { width: 100 } } },
  { name: "width fill, a size in a range that never showed", layout: row, a: { size_mode: ["fill", "fixed"] }, narrow: { size: { width: 100 } } },
  { name: "height fill, fixed in a range", layout: column, a: { size_mode: ["fixed", "fill"] }, narrow: { size_mode: ["fixed", "fixed"], size: { height: 100 } } },
  { name: "a range height", layout: row, narrow: { size: { height: 70 } } },
  { name: "a percent, fixed in a range", layout: row, a: percent, narrow: { size_rel: null, size: { width: 100 } } },
  { name: "a percent, a size in a range that never showed", layout: row, a: percent, narrow: { size: { width: 100 } } },
  { name: "a range that fills", layout: row, narrow: { size_mode: ["fill", "fixed"] } },
  { name: "a range percent", layout: row, narrow: { size_rel: { width: { percent: 25, of: "parent" } } } },
  { name: "a hug side, fixed in a range", layout: row, a: { kind: "text", size_mode: ["hug", "fixed"], text: { characters: "One two", font_size: 16, font_id: "lh-pinned" } }, narrow: { size_mode: ["fixed", "fixed"], size: { width: 150 } } },
  { name: "max in a range", layout: row, narrow: { max: [100, 10000] } },
  { name: "min in a range", layout: row, narrow: { min: [260, 0] } },
  { name: "two ranges", layout: row, narrow: { size: { width: 150 } }, phone: { size: { width: 80 } } },
  { name: "two ranges over fill", layout: row, a: { size_mode: ["fill", "fixed"] }, narrow: { size_mode: ["fixed", "fixed"], size: { width: 150 } }, phone: { size_mode: ["fixed", "fixed"], size: { width: 80 } } },
  { name: "column, a range width", layout: column, narrow: { size: { width: 100 } } },
  { name: "grid, a percent, fixed in a range", layout: grid, a: percent, narrow: { size_rel: null, size: { width: 100 } } },
  { name: "grid, fill, fixed in a range", layout: grid, a: { size_mode: ["fill", "fixed"] }, narrow: { size_mode: ["fixed", "fixed"], size: { width: 100 } } },
  { name: "locked, width fill, fixed in a range", layout: row, a: { locked: true, size_mode: ["fill", "fixed"] }, narrow: { size_mode: ["fixed", "fixed"], size: { width: 100 } } },
  { name: "locked, plain", layout: row, a: { locked: true } },
  { name: "pinned to both sides", layout: row, a: { size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 40, end: 60 }, y: { kind: "start", offset: 90 } } } },
  { name: "pinned to both sides in a range", layout: row, narrow: { size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 40, end: 60 }, y: { kind: "start", offset: 90 } } } },
  { name: "pinned to both sides from the left edge", layout: row, a: { size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 10, end: 60 }, y: { kind: "start", offset: 10 } } } },
  { name: "pinned at the far corner, in a range at the near one", layout: row, a: { placement: { x: { kind: "end", offset: 10 }, y: { kind: "end", offset: 10 } } }, narrow: { placement: { x: { kind: "start", offset: 40 }, y: { kind: "start", offset: 90 } } } },
  { name: "no ranges, a percent", layout: row, a: percent, plain: true },
  { name: "no ranges, locked", layout: row, a: { locked: true }, plain: true },
  { name: "no ranges, width fill", layout: row, a: { size_mode: ["fill", "fixed"] }, plain: true },
];

type Action = "off" | "off by the assistant" | "on" | "group" | "wrap" | "ungroup";

let renderer: RustRenderer;
beforeAll(async () => {
  if (F.hasWasm) renderer = await F.openRenderer();
});
afterAll(() => renderer?.dispose());

const doc = (store: DocumentStore) => store.getDocument() as Document;
const project = (view: Document) => projectWith(renderer)(view);

/** The boxes of "a" and "b" with the screen this wide, counted from the screen. */
function seen(document: Document, width: number) {
  const boxes = project(widthViewDocument(document, "pg", "screen", width)!);
  return Object.fromEntries(["a", "b"].map((id) => {
    const box = boxes.find((item) => item.id === id)!;
    return [id, [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 10) / 10)];
  }));
}

function design(variant: Variant, width: number, layout: Layout): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, ...(variant.plain ? {} : { breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 300 }, { id: parseId("narrow"), name: "Narrow", min_width: 300, max_width: 500 }] }) } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const { kind = "rect", locked, ...over } = (variant.a ?? {}) as { kind?: "rect" | "text"; locked?: boolean };
  const range = (id: string, set: WidthOverrideSet | undefined): Operation[] => (set ? [{ kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId(id)], set }] : []);
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, width, 300], { layout })),
    add(F.leaf("a", kind, "screen", [20, 20, 200, 30], { paint: red, ...over })),
    add(F.leaf("b", "rect", "screen", [20, 120, 40, 20], { paint: { ...red, g: 120 } })),
    ...range("narrow", variant.narrow),
    ...range("phone", variant.phone),
    ...(locked ? [{ kind: "UpdateNode" as const, id: parseId("a"), patch: { locked: true } }] : []),
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

/** One action as the editor sends it on; `keeps` false leaves out the step that keeps sizes at every width. */
function act(store: DocumentStore, action: Action, variant: Variant, keeps = true): string | null {
  const document = doc(store);
  const scene = project(document);
  const input = { document, pageId: "pg", sceneNodes: scene };
  const made =
    action === "off" ? setLayoutCommand({ document, pageId: "pg", id: "screen", layout: { kind: "none" }, drawn: scene })
    : action === "on" ? autoLayoutCommand({ ...input, selection: ["screen"] })
    : action === "ungroup" ? ungroupSelectionCommand({ ...input, selection: ["box"] })
    : action === "off by the assistant" ? { ok: true as const, batch: { expected_revision: document.manifest.revision, operations: withAssistantLayouts(document, [{ kind: "SetLayout", id: parseId("screen"), layout: { kind: "none" } }], scene) } }
    : groupSelectionCommand({ ...input, selection: ["a", "b"], into: action === "wrap" ? "frame" : "group", makeId: () => "box" });
  if (!made.ok) return made.message;
  const edit = F.editorBatch(document, made.batch, scene);
  const batch: CanvasBatch = keeps ? withRangeSizes(document, edit, project, scene) : edit;
  const sent = store.applyBatch(batch);
  if (!sent.ok) throw new Error(`${sent.error.code} ${sent.error.message}`);
  expect(variant.name).toBeTruthy();
  return null;
}

/** The document without what counts the edits. */
const canonical = (document: Document) => JSON.stringify(document, (key, value) => (key === "revision" || key === "modified" || key === "updated_at" ? undefined : value));

/** Refused for the locked layer: the same actions refuse it without any range. */
const REFUSES: Action[] = ["on", "group", "wrap", "ungroup"];

describe.skipIf(!F.hasWasm)("layout actions keep the look at every width", () => {
  const actions: Action[] = ["off", "off by the assistant", "on", "group", "wrap", "ungroup"];
  const cases = VARIANTS.flatMap((variant) => actions.flatMap((action) => [800, 400].map((width) => [`${action} | ${variant.name} | at ${width}`, variant, action, width] as const)));

  it.each(cases)("%s", (_name, variant, action, width) => {
    const locked = Boolean(variant.a?.["locked"]);
    const store = design(variant, width, action === "on" ? { kind: "none" } : variant.layout);
    if (action === "ungroup") {
      if (locked) return;
      expect(act(store, "group", variant)).toBeNull();
    }
    const before = widths(width, variant.plain).map((at) => seen(doc(store), at));
    // Switched on, a side that says fill fills: what the command draws there by itself is what is expected.
    if (action === "on" && !locked) {
      const twin = design(variant, width, { kind: "none" });
      expect(act(twin, action, variant, false)).toBeNull();
      widths(width, variant.plain).forEach((at, index) => {
        for (const id of ["a", "b"]) {
          const node = doc(twin).manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
          const range = at < 300 ? "phone" : at < 500 ? "narrow" : null;
          const modes = range && !variant.plain ? nodeForRange(node, range).size_mode : node.size_mode;
          for (const axis of [0, 1]) if (modes[axis] === "fill") before[index]![id]![axis + 2] = seen(doc(twin), at)[id]![axis + 2]!;
        }
      });
    }
    const said = canonical(doc(store));
    const refused = act(store, action, variant);
    if (locked && REFUSES.includes(action)) return;
    expect(refused).toBeNull();
    const after = widths(width, variant.plain).map((at) => seen(doc(store), at));
    const band = (at: number) => (at < 300 ? 0 : at < 500 ? 1 : 2);
    const found: string[] = [];
    widths(width, variant.plain).forEach((at, index) => {
      for (const id of ["a", "b"]) {
        // The view worked in: places too. Every other range: sizes.
        const part = (box: number[]) => (band(at) === band(width) ? box : box.slice(2)).join();
        if (part(before[index]![id]!) !== part(after[index]![id]!)) found.push(`${id} at ${at}: ${before[index]![id]!.join()} -> ${after[index]![id]!.join()}`);
      }
    });
    if (locked) expect(doc(store).manifest.pages[0]!.nodes.find((node) => node.id.value === "a")!.locked).toBe(true);
    expect(found).toEqual([]);
    // What keeps the sizes is part of the same step: one undo gives the document back.
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(canonical(doc(store))).toBe(said);
  });
});

describe.skipIf(!F.hasWasm)("a screen that is not as wide as it says", () => {
  const boxes = (store: DocumentStore) => project(doc(store)).filter((box) => ["a", "b"].includes(box.id)).map((box) => [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 10) / 10));

  // The canvas draws a screen that fills as wide as the page, whatever width it stores.
  it.each(["off", "off by the assistant", "group", "wrap"] as const)("%s keeps the look of a screen that fills", (action) => {
    const store = design({ name: "a percent of a screen that fills", layout: action.startsWith("off") ? row : { kind: "none" }, a: percent }, 330, action.startsWith("off") ? row : { kind: "none" });
    const filled = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: parseId("screen"), patch: { size_mode: ["fill", "fixed"] } }] });
    expect(filled.ok).toBe(true);
    const before = boxes(store);
    expect(before[0]![2]).toBeGreaterThan(600);
    expect(act(store, action, { name: "fills", layout: row })).toBeNull();
    expect(boxes(store)).toEqual(before);
  });

  it.each(["group", "frame"] as const)("a %s around a whole screen is made, and its layers keep their sizes", (into) => {
    const store = design({ name: "a whole screen", layout: row, a: percent, narrow: { size: { width: 100 } } }, 800, row);
    const document = doc(store);
    const before = boxes(store);
    const scene = project(document);
    const made = groupSelectionCommand({ document, pageId: "pg", sceneNodes: scene, selection: ["screen"], into, makeId: () => "box" });
    if (!made.ok) throw new Error(made.message);
    const sent = store.applyBatch(withRangeSizes(document, F.editorBatch(document, made.batch, scene), project, scene));
    expect(sent.ok).toBe(true);
    expect(boxes(store)).toEqual(before);
  });
});
