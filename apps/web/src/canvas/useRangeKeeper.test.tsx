/** The editor's step that keeps sizes at every width, for its own batches and for those of the assistant. */
import { describe, expect, it } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { parseId, type Document, type Operation } from "@layouthero/core";
import * as F from "./lookTruth.fixture.ts";
import { setLayoutCommand } from "./nodeCommand.ts";
import { useRangeKeeper } from "./useRangeKeeper.ts";

const padding = { top: 10, right: 10, bottom: 10, left: 10 };

/** A screen 400 wide, in the narrow range, with a filling layer that the range gives 100 px. */
function design() {
  const empty = F.emptyDocument();
  const store = F.storeOf({ ...empty, manifest: { ...empty.manifest, breakpoints: [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }] } });
  const add = (node: ReturnType<typeof F.leaf>): Operation => ({ kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId("pg") }) });
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    add(F.leaf("screen", "frame", null, [0, 0, 400, 300], { layout: { kind: "row", gap: 8, padding, align: "start" } })),
    add(F.leaf("a", "rect", "screen", [20, 20, 60, 30], { size_mode: ["fill", "fixed"] })),
    { kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("narrow")], set: { size_mode: ["fixed", "fixed"], size: { width: 100 } } },
  ] });
  if (!made.ok) throw new Error(made.error.message);
  return store;
}

const none = { kind: "none" } as const;

describe.skipIf(!F.hasWasm)("the editor keeps sizes at every width", () => {
  it.each(["the inspector", "the assistant"])("when %s switches a layout off inside a range", async (who) => {
    const store = design();
    const document = store.getDocument() as Document;
    const urls = { current: {} };
    const hook = renderHook(() => useRangeKeeper(F.openRenderer, document, urls));
    const made = setLayoutCommand({ document, pageId: "pg", id: "screen", layout: none });
    if (!made.ok) throw new Error(made.message);
    // History is named after what the person did, not after the steps beside it.
    await waitFor(() => expect(hook.result.current.keep(document, made.batch, null).asked).toEqual(made.batch.operations));
    await waitFor(() => expect(hook.result.current.keep(document, made.batch, null).operations.length).toBeGreaterThan(made.batch.operations.length));
    const renderer = await F.openRenderer();
    const drawn = F.boxesOf(renderer, document);
    const batch = who === "the assistant"
      ? { expected_revision: document.manifest.revision, operations: hook.result.current.keepProposal(document, [{ kind: "SetLayout", id: parseId("screen"), layout: none }], drawn) }
      : hook.result.current.keep(document, F.editorBatch(document, (setLayoutCommand({ document, pageId: "pg", id: "screen", layout: none, drawn }) as typeof made & { ok: true }).batch, drawn), drawn);
    expect(store.applyBatch(batch).ok).toBe(true);
    const a = (store.getDocument() as Document).manifest.pages[0]!.nodes.find((node) => node.id.value === "a")!;
    // Filled 748 of the wide screen (768) before; 100 in the range, then and now.
    expect(a.geometry.width).toBe(748);
    expect(a.width_overrides?.[0]?.set.size).toEqual({ width: 100 });
    expect(F.boxesOf(renderer, store.getDocument() as Document).find((box) => box.id === "a")!.width).toBe(100);
    renderer.dispose();
    hook.unmount();
  });
});
