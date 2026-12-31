/**
 * @vitest-environment node
 *
 * A locked layer is opened and locked again within a layout action, so that it keeps its look. Nothing a person reads
 * says it was unlocked, and it is locked at every step of the history.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type DocumentStore, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { labelForOperations } from "../editor/history.ts";
import { translateNow } from "../i18n/index.ts";
import { setLayoutCommand } from "./nodeCommand.ts";
import { withAssistantLayouts, withRangeSizes } from "./rangeKeep.ts";
import { doc, projector } from "./rangeHarness.ts";
import type { CanvasBatch } from "./types.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };

function design(): DocumentStore {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, 800, 300], { layout: { kind: "row", gap: 8, padding, align: "start" } })),
    add(F.leaf("a", "rect", "screen", [20, 20, 60, 30], { size_mode: ["fill", "fixed"] })),
    { kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("narrow")], set: { size_mode: ["fixed", "fixed"], size: { width: 100 } } },
    { kind: "UpdateNode", id: parseId("a"), patch: { locked: true } },
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

let renderer: RustRenderer;
beforeAll(async () => {
  if (F.hasWasm) renderer = await F.openRenderer();
});
afterAll(() => renderer?.dispose());

const off: Operation = { kind: "SetLayout", id: parseId("screen"), layout: { kind: "none" } };

describe.skipIf(!F.hasWasm)("a locked layer in a layout action", () => {
  it.each(["the inspector", "the assistant"])("is never said to be unlocked when %s switches the layout off", (who) => {
    const store = design();
    const document = doc(store);
    const project = projector(renderer);
    const drawn = project(document);
    let batch: CanvasBatch;
    if (who === "the assistant") batch = { expected_revision: document.manifest.revision, operations: withAssistantLayouts(document, [off], drawn) };
    else {
      const made = setLayoutCommand({ document, pageId: "pg", id: "screen", layout: { kind: "none" }, drawn });
      if (!made.ok) throw new Error(made.message);
      batch = F.editorBatch(document, made.batch, drawn);
    }
    batch = withRangeSizes(document, batch, project, drawn);
    expect(batch.operations.some((operation) => operation.kind === "UpdateNode" && operation.patch.locked === false)).toBe(true);
    // The history entry is named after the first step.
    expect(labelForOperations(batch.operations).startsWith(translateNow("history.op.SetLayout"))).toBe(true);
    expect(store.applyBatch(batch).ok).toBe(true);
    const node = (from: Document) => from.manifest.pages[0]!.nodes.find((item) => item.id.value === "a")! as unknown as Record<string, unknown>;
    // What a list of changes compares: the layer before and after.
    const before = node(document);
    const after = node(doc(store));
    const changed = Object.keys({ ...before, ...after }).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    expect(changed).not.toContain("locked");
    const locked = (from: Document) => node(from)["locked"];
    expect(locked(doc(store))).toBe(true);
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(locked(doc(store))).toBe(true);
    expect(store.redo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(locked(doc(store))).toBe(true);
  });
});
