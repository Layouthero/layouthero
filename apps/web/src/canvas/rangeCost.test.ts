/** What the step that keeps sizes at every width costs: nothing where no layout changes, and no picture where one does. */
import { describe, expect, it, vi } from "vitest";
import { parseId, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { needsRangeSizes, projectWith, withRangeSizes } from "./rangeKeep.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };
const row = { kind: "row", gap: 8, padding, align: "start" } as const;

function design() {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, 800, 600], { layout: row })),
    add(F.leaf("a", "rect", "screen", [20, 20, 60, 30])),
    add(F.leaf("b", "rect", "screen", [90, 20, 40, 20])),
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

const quiet: [string, Operation[]][] = [
  ["a held arrow key", [{ kind: "UpdateNode", id: parseId("a"), patch: { geometry: { x: 21, y: 20, width: 60, height: 30, rotation: 0 } } }]],
  ["a layer moved to another place in the row", [{ kind: "MoveNode", id: parseId("b"), parent_id: parseId("screen"), index: 0 }]],
  ["another layout where one is on", [{ kind: "SetLayout", id: parseId("screen"), layout: { ...row, kind: "column" } }]],
  ["several gestures without a layout switch", [{ kind: "UpdateNode", id: parseId("a"), patch: { name: "A" } }, { kind: "UpdateNode", id: parseId("b"), patch: { name: "B" } }]],
];

describe("the cost of keeping sizes at every width", () => {
  it.each(quiet)("is nothing for %s", (_name, operations) => {
    const document = design().getDocument() as never;
    const batch = { expected_revision: 1, operations };
    const project = vi.fn(() => []);
    expect(needsRangeSizes(document, operations)).toBe(false);
    expect(withRangeSizes(document, batch, project, null)).toBe(batch);
    expect(project).not.toHaveBeenCalled();
  });

  it("measures without painting", () => {
    const scene = { nodes: [] };
    const renderer = { projectShapes: vi.fn(() => scene), projectFrame: vi.fn(() => scene) };
    projectWith(renderer as unknown as RustRenderer)(design().getDocument() as never);
    expect(renderer.projectShapes).not.toHaveBeenCalled();
    expect(renderer.projectFrame).toHaveBeenCalledWith(expect.anything(), 1440, 900, { profile: "shapes", raster: false });
  });
});
