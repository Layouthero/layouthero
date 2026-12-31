/**
 * @vitest-environment node
 *
 * A layout switched on in a project with width ranges does what it does in a project without them: a layer that says
 * fill fills, at every width, and nothing is written for it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type DocumentStore, type Layout, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { autoLayoutCommand } from "./autoLayout.ts";
import { setLayoutCommand } from "./nodeCommand.ts";
import { doc, seen, send } from "./rangeHarness.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const red = { kind: "solid", r: 220, g: 40, b: 40, a: 255 } as const;
const LAYOUTS: Layout[] = [
  { kind: "row", gap: 8, padding, align: "start" },
  { kind: "column", gap: 8, padding, align: "start" },
  { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start" },
];

/** A screen without a layout; `a` says fill and is stored 60 wide. */
function design(width: number, ranges: boolean): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, ...(ranges ? { breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } : {}) } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, width, 300])),
    add(F.leaf("a", "rect", "screen", [20, 20, 60, 30], { paint: red, size_mode: ["fill", "fixed"] })),
    add(F.leaf("b", "rect", "screen", [20, 120, 40, 20], { paint: { ...red, g: 120 } })),
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

const stored = (document: Document) => document.manifest.pages[0]!.nodes;

let renderer: RustRenderer;
beforeAll(async () => {
  if (F.hasWasm) renderer = await F.openRenderer();
});
afterAll(() => renderer?.dispose());

const widthsFrom = (own: number) => (own === 800 ? [800, 390] : [768, 400]);

describe.skipIf(!F.hasWasm)("a layout switched on with width ranges", () => {
  const cases = LAYOUTS.flatMap((layout) => [800, 400].map((width) => [`${layout.kind}, worked at ${width}`, layout, width] as const));

  it.each(cases)("as the inspector switches it: %s", (_name, layout, width) => {
    const [ranged, plain] = [design(width, true), design(width, false)];
    for (const store of [ranged, plain]) send(renderer, store, (document, drawn) => setLayoutCommand({ document, pageId: "pg", id: "screen", layout, drawn }));
    expect(stored(doc(ranged))).toEqual(stored(doc(plain)));
    for (const at of widthsFrom(width)) expect(seen(renderer, doc(ranged), at, ["a", "b"])).toEqual(seen(renderer, doc(plain), at, ["a", "b"]));
  });

  it.each([800, 400])("as Add auto layout makes it, worked at %s", (width) => {
    const [ranged, plain] = [design(width, true), design(width, false)];
    for (const store of [ranged, plain]) send(renderer, store, (document, scene) => autoLayoutCommand({ document, pageId: "pg", selection: ["screen"], sceneNodes: scene }));
    expect(stored(doc(ranged))).toEqual(stored(doc(plain)));
    for (const at of widthsFrom(width)) expect(seen(renderer, doc(ranged), at, ["a", "b"])).toEqual(seen(renderer, doc(plain), at, ["a", "b"]));
  });

  const swaps = [[0, 1], [0, 2], [1, 0]] as const;
  it.each(swaps.flatMap(([from, to]) => [800, 400].map((width) => [`${LAYOUTS[from]!.kind} off, ${LAYOUTS[to]!.kind} on, worked at ${width}`, from, to, width] as const)))("%s", (_name, from, to, width) => {
    const run = (ranges: boolean, at: number) => {
      const store = design(at, ranges);
      for (const layout of [LAYOUTS[from]!, { kind: "none" } as const, LAYOUTS[to]!]) send(renderer, store, (document, drawn) => setLayoutCommand({ document, pageId: "pg", id: "screen", layout, drawn }));
      return doc(store);
    };
    const ranged = run(true, width);
    expect(stored(ranged)[1]!.size_mode).toEqual(["fill", "fixed"]);
    // At each width: what the same commands give with the screen that wide, in a project without ranges.
    for (const at of widthsFrom(width)) expect(seen(renderer, ranged, at, ["a", "b"])).toEqual(seen(renderer, run(false, at), at, ["a", "b"]));
  });
});
