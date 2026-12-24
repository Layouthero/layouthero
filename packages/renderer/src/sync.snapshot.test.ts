// K07 stage 3: diffing store snapshots (shared nodes, shared pages) must give exactly the diff
// of deep copies of the same documents, across random edits, undo and redo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentStore, cloneDocument, parseId, type Batch } from "@layouthero/core";
import { randomDocument, randomOperation, rng } from "../../core/src/k07-fixtures";
import { diffDocuments } from "./sync.ts";

let clock = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock = 0;
});
afterEach(() => {
  vi.useRealTimers();
});
const tick = () => {
  clock += 1;
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 21, 12, 0, 0, 0) + clock * 1000));
};

describe("K07 stage 3 diffDocuments on snapshots", () => {
  it("random edit, undo and redo sequences: snapshot diff equals the diff of deep copies", () => {
    let compared = 0;
    let patches = 0;
    for (let seed = 0; seed < 60; seed += 1) {
      const r = rng(seed * 31 + 5);
      const { doc, ids } = randomDocument(seed, 1);
      const store = new DocumentStore({ document: doc });
      let prevSnap = store.getSnapshot();
      let prevCopy = cloneDocument(prevSnap);
      for (let step = 0; step < 14; step += 1) {
        tick();
        const roll = r();
        if (roll < 0.15) store.undo();
        else if (roll < 0.25) store.redo();
        else {
          const batch: Batch = {
            expected_revision: store.getRevision(),
            operations: [randomOperation(r, ids, store.getDocument())],
          };
          store.applyBatch(batch);
        }
        const nextSnap = store.getSnapshot();
        const nextCopy = cloneDocument(nextSnap);
        const viaSnapshot = diffDocuments(prevSnap as never, nextSnap as never);
        const viaCopies = diffDocuments(prevCopy, nextCopy);
        expect(viaSnapshot).toEqual(viaCopies);
        compared += 1;
        if (!viaSnapshot.structural && viaSnapshot.changes.length > 0) patches += 1;
        prevSnap = nextSnap;
        prevCopy = nextCopy;
      }
    }
    expect(compared).toBeGreaterThan(500);
    expect(patches).toBeGreaterThan(30);
  }, 120_000);

  it("a page or node list that is the same object is not walked", () => {
    const { doc, ids } = randomDocument(3, 1);
    const store = new DocumentStore({ document: doc });
    const a = store.getSnapshot();
    tick();
    store.applyBatch({
      expected_revision: 1,
      operations: [
        { kind: "UpdateNode", id: parseId(ids[0]!), patch: { geometry: { x: 9, y: 9, width: 5, height: 5, rotation: 0 } } },
      ],
    });
    const b = store.getSnapshot();
    // A page the edit did not touch is the very same object in both snapshots.
    const pages = a.manifest.pages;
    const untouched = pages.findIndex((page) => !page.nodes.some((n) => n.id.value === ids[0]));
    if (untouched >= 0) expect(b.manifest.pages[untouched]).toBe(pages[untouched]);
    const diff = diffDocuments(a as never, b as never);
    expect(diff.structural).toBe(false);
    expect(diff.changes.map((c) => c.id)).toEqual([ids[0]]);
  });
});
