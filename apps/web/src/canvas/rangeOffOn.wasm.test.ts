/**
 * @vitest-environment node
 *
 * A layout switched off and then on again, in a project with width ranges: a layer that fills fills again, as in a
 * project without them, and every width looks as before the first step.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type DocumentStore, type Layout, type Operation, type WidthOverrideSet } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { setLayoutCommand } from "./nodeCommand.ts";
import { doc, seen, send } from "./rangeHarness.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const LAYOUTS: Layout[] = [
  { kind: "row", gap: 8, padding, align: "start" },
  { kind: "column", gap: 8, padding, align: "start" },
  { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start" },
];

const percent = { width: { percent: 50, of: "parent" } } as const;
/** What the layer `a` is, and what the narrow range says about it. */
const VARIANTS: { name: string; a: Record<string, unknown>; narrow?: WidthOverrideSet; inner?: true }[] = [
  { name: "fill", a: { size_mode: ["fill", "fixed"] } },
  { name: "fill, fixed in the range", a: { size_mode: ["fill", "fixed"] }, narrow: { size_mode: ["fixed", "fixed"], size: { width: 100 } } },
  { name: "fixed, a range size", a: {}, narrow: { size: { width: 100, height: 70 } } },
  { name: "a percent", a: { size_rel: percent } },
  { name: "a range percent", a: {}, narrow: { size_rel: { width: { percent: 25, of: "parent" } } } },
  { name: "a max in the range", a: {}, narrow: { max: [100, 10000] } },
  { name: "a frame that hugs", a: {}, inner: true },
];

function design(variant: (typeof VARIANTS)[number], width: number, layout: Layout): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, width, 300], { layout })),
    add(F.leaf("a", variant.inner ? "frame" : "rect", "screen", [20, 20, 200, 30], { paint: red, ...variant.a, ...(variant.inner ? { layout: LAYOUTS[0]!, size_mode: ["hug", "hug"] } : {}) })),
    ...(variant.inner ? [add(F.leaf("in", "rect", "a", [0, 0, 70, 20], { paint: red }))] : []),
    add(F.leaf("b", "rect", "screen", [20, 120, 40, 20], { paint: { ...red, g: 120 } })),
    ...(variant.narrow ? [{ kind: "SetWidthOverride" as const, id: parseId("a"), range_ids: [parseId("narrow")], set: variant.narrow }] : []),
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

const modes = (document: Document) => document.manifest.pages[0]!.nodes.map((node) => ({
  id: node.id.value,
  mode: node.size_mode.join(),
  rangeModes: node.width_overrides?.flatMap((item) => (item.set.size_mode ? [item.set.size_mode.join()] : [])) ?? [],
}));

let renderer: RustRenderer;
beforeAll(async () => {
  if (F.hasWasm) renderer = await F.openRenderer();
});
afterAll(() => renderer?.dispose());

describe.skipIf(!F.hasWasm)("layout off and on again with width ranges", () => {
  const cases = VARIANTS.flatMap((variant) => LAYOUTS.flatMap((layout) => [800, 400].map((width) => [`${variant.name}, ${layout.kind}, worked at ${width}`, variant, layout, width] as const)));
  it.each(cases)("%s", (_name, variant, layout, width) => {
    const store = design(variant, width, layout);
    const widths = width === 800 ? [800, 390] : [768, 400];
    const sizes = () => widths.map((at) => Object.values(seen(renderer, doc(store), at, ["a", "b"])).map((box) => box!.slice(2)));
    const before = sizes();
    const said = modes(doc(store));
    const set = (next: Layout) => send(renderer, store, (document, drawn) => setLayoutCommand({ document, pageId: "pg", id: "screen", layout: next, drawn }));
    for (let turn = 0; turn < 2; turn += 1) {
      set({ kind: "none" });
      set(layout);
      expect(modes(doc(store))).toEqual(said);
      expect(sizes()).toEqual(before);
    }
  });
});
